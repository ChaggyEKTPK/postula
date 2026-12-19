import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { pool } from '../../db/pool.js';
import { withTransaction } from '../../db/transaction.js';
import { DEMO_MAX_APPLICATIONS } from '../../lib/demo.js';
import { isDemoUser } from '../../db/demo.js';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../lib/errors.js';
import { ensureApplicationOwned } from '../../db/ownership.js';
import { decodeCursor, encodeCursor } from '../../lib/pagination.js';
import type { PaginationQuery } from '../../lib/pagination.js';
import { rethrowCheckViolation } from '../../lib/pg-errors.js';
import { buildUpdateSet } from '../../lib/sql.js';
import type {
  ApplicationEstado,
  CreateApplicationInput,
  ListApplicationsQuery,
  UpdateApplicationInput,
  UpdateStatusInput,
} from './schemas.js';

/**
 * Lógica de negocio de postulaciones.
 *
 * Todas las consultas filtran por `user_id`: el dueño se pasa desde el token,
 * nunca desde el body. Un recurso de otro usuario se trata como inexistente
 * (404) para no revelar que existe.
 */

/** Columnas que se devuelven por HTTP (sin `user_id`). */
const COLUMNS = `id, empresa, puesto, url, modalidad, ubicacion,
  salario_min, salario_max, moneda, estado, fuente, notas,
  aplicado_en, job_posting_id, created_at, updated_at`;

/**
 * Columnas públicas de una postulación, para reutilizarlas en consultas de
 * otros módulos (la conversión de vacantes busca por `job_posting_id`).
 */
export const APPLICATION_COLUMNS = COLUMNS;

/** Columnas editables por `PATCH /applications/:id` (allowlist del SQL). */
const UPDATE_COLUMNS = [
  'empresa',
  'puesto',
  'url',
  'modalidad',
  'ubicacion',
  'salario_min',
  'salario_max',
  'moneda',
  'fuente',
  'notas',
  'aplicado_en',
] as const;

export type Application = {
  id: string;
  empresa: string;
  puesto: string;
  url: string | null;
  modalidad: string | null;
  ubicacion: string | null;
  salario_min: number | null;
  salario_max: number | null;
  moneda: string;
  estado: ApplicationEstado;
  fuente: string | null;
  notas: string | null;
  aplicado_en: string | null;
  job_posting_id: string | null;
  created_at: Date;
  updated_at: Date;
};

export type ApplicationEvent = {
  id: string;
  application_id: string;
  estado_anterior: ApplicationEstado | null;
  estado_nuevo: ApplicationEstado;
  nota: string | null;
  created_at: Date;
};

export type ListApplicationsResult = {
  applications: Application[];
  nextCursor: string | null;
};

export type ListApplicationEventsResult = {
  events: ApplicationEvent[];
  nextCursor: string | null;
};

/**
 * Tope de eventos que viajan en el detalle.
 *
 * El historial completo se consulta en `GET /applications/:id/events`, que sí
 * está paginado. Así el detalle no crece sin límite si alguien cambia el estado
 * muchas veces.
 */
const DETAIL_EVENTS_LIMIT = 100;

/** `%` y `_` son comodines de ILIKE; si el usuario los escribe, son literales. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

/**
 * Contenido de un cursor de postulaciones ya decodificado: la fecha de
 * creación de la última fila de la página y su id (desempate del orden).
 */
type CursorPayload = {
  created_at: string;
  id: string;
};

/** Adapta una postulación al cursor opaco compartido de `pagination.ts`. */
function encodeApplicationCursor(application: Application): string {
  return encodeCursor(application.created_at, application.id);
}

/** Recupera `created_at` e `id` desde el cursor opaco, ya validados por `decodeCursor`. */
function decodeApplicationCursor(raw: string): CursorPayload {
  const { value, id } = decodeCursor(raw);

  return { created_at: value, id };
}

/**
 * Inserta una postulación y su evento inicial dentro de una transacción.
 *
 * Lo usan el alta normal (`createApplication`, que abre su propia
 * transacción) y la conversión de vacantes importadas (que llega con la
 * transacción abierta para bloquear el borrador). El tope demo se cuenta
 * aquí dentro para que dos altas simultáneas no se cuelen sobre el máximo.
 * Si el estado inicial es `aplicado` y no se envió `aplicado_en`, la base
 * pone la fecha actual (`CURRENT_DATE`).
 */
export async function createApplicationRecord(
  client: PoolClient,
  userId: string,
  input: CreateApplicationInput,
  jobPostingId: string | null = null,
): Promise<Application> {
  if (await isDemoUser(userId)) {
    const count = await client.query<{ total: number }>(
      'SELECT COUNT(*)::int AS total FROM applications WHERE user_id = $1',
      [userId],
    );

    if (count.rows[0]!.total >= DEMO_MAX_APPLICATIONS) {
      throw new ForbiddenError(
        `La cuenta demo alcanzó el máximo de ${DEMO_MAX_APPLICATIONS} postulaciones`,
      );
    }
  }

  const result = await client.query<Application>(
    `INSERT INTO applications (
       user_id, empresa, puesto, url, modalidad, ubicacion,
       salario_min, salario_max, moneda, estado, fuente, notas, aplicado_en,
       job_posting_id
     )
     VALUES (
       $1, $2, $3, $4, $5, $6,
       $7, $8, $9, $10, $11, $12,
       COALESCE($13, CASE WHEN $10 = 'aplicado' THEN CURRENT_DATE END),
       $14
     )
     RETURNING ${COLUMNS}`,
    [
      userId,
      input.empresa,
      input.puesto,
      input.url ?? null,
      input.modalidad ?? null,
      input.ubicacion ?? null,
      input.salario_min ?? null,
      input.salario_max ?? null,
      input.moneda,
      input.estado,
      input.fuente ?? null,
      input.notas ?? null,
      input.aplicado_en ?? null,
      jobPostingId,
    ],
  );

  const application = result.rows[0];

  if (!application) {
    throw new Error('No se pudo crear la postulación');
  }

  await client.query(
    `INSERT INTO application_events (
       application_id, estado_anterior, estado_nuevo
     )
     VALUES ($1, NULL, $2)`,
    [application.id, application.estado],
  );

  return application;
}

/**
 * Crea una postulación y su evento inicial en la misma transacción.
 *
 * Si el estado inicial es `aplicado` y no se envió `aplicado_en`, la base pone
 * la fecha actual (`CURRENT_DATE`).
 */
export async function createApplication(
  userId: string,
  input: CreateApplicationInput,
): Promise<Application> {
  try {
    return await withTransaction(async (client) =>
      createApplicationRecord(client, userId, input),
    );
  } catch (error) {
    rethrowCheckViolation(
      error,
      'Datos inválidos para la postulación',
    );
  }
}

/** Operación de las llaves de idempotencia guardadas en esta tabla. */
const IDEMPOTENCY_OPERATION = 'POST /applications';

/** JSON con claves ordenadas: el mismo cuerpo lógico siempre hashea igual. */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null';
  }

  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }

  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`);

  return `{${entries.join(',')}}`;
}

/**
 * Crea una postulación con idempotencia opcional por llave del cliente.
 *
 * Primera llamada con una llave: crea y responde `created: true`. La
 * repetición con la misma llave y el mismo cuerpo devuelve la postulación
 * ya creada (`created: false`); con otro cuerpo responde 409, porque
 * reutilizar la llave en una operación distinta es un error del cliente,
 * no un reintento. El cuerpo no se guarda: solo su sha256.
 *
 * La concurrencia se serializa con un advisory lock por (usuario, llave)
 * dentro de la misma transacción que crea: dos envíos simultáneos con la
 * misma llave no pueden colarse ambos a crear.
 */
export async function createApplicationIdempotent(
  userId: string,
  input: CreateApplicationInput,
  idempotencyKey: string,
): Promise<{ application: Application; created: boolean }> {
  const requestHash = createHash('sha256')
    .update(canonicalJson(input))
    .digest('hex');

  try {
    return await withTransaction(async (client) => {
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [`${userId}:${IDEMPOTENCY_OPERATION}:${idempotencyKey}`],
      );

      const existing = await client.query<{
        request_hash: string;
        application_id: string;
      }>(
        `SELECT request_hash, application_id
         FROM idempotency_keys
         WHERE user_id = $1 AND operation = $2 AND idempotency_key = $3`,
        [userId, IDEMPOTENCY_OPERATION, idempotencyKey],
      );

      const seen = existing.rows[0];

      if (seen) {
        if (seen.request_hash !== requestHash) {
          throw new ConflictError(
            'La clave de idempotencia ya se usó con otros datos',
          );
        }

        const application = await client.query<Application>(
          `SELECT ${COLUMNS} FROM applications WHERE id = $1 AND user_id = $2`,
          [seen.application_id, userId],
        );

        return { application: application.rows[0]!, created: false };
      }

      const application = await createApplicationRecord(client, userId, input);

      await client.query(
        `INSERT INTO idempotency_keys (
           user_id, operation, idempotency_key, request_hash, application_id
         )
         VALUES ($1, $2, $3, $4, $5)`,
        [userId, IDEMPOTENCY_OPERATION, idempotencyKey, requestHash, application.id],
      );

      return { application, created: true };
    });
  } catch (error) {
    rethrowCheckViolation(error, 'Datos inválidos para la postulación');
  }
}

/**
 * Lista las postulaciones del usuario con filtros y paginación keyset.
 *
 * Keyset (`created_at`, `id`) en vez de `OFFSET`: no se saltan ni repiten filas
 * cuando hay inserciones entre una página y la siguiente.
 */
export async function listApplications(
  userId: string,
  query: ListApplicationsQuery,
): Promise<ListApplicationsResult> {
  const conditions = ['user_id = $1'];
  const params: unknown[] = [userId];

  if (query.estado) {
    params.push(query.estado);
    conditions.push(`estado = $${params.length}`);
  }

  if (query.empresa) {
    params.push(`%${escapeLike(query.empresa)}%`);
    conditions.push(`empresa ILIKE $${params.length} ESCAPE '\\'`);
  }

  if (query.desde) {
    params.push(query.desde);
    conditions.push(`created_at >= $${params.length}::date`);
  }

  if (query.hasta) {
    params.push(query.hasta);
    conditions.push(`created_at < ($${params.length}::date + 1)`);
  }

  if (query.q) {
    params.push(`%${escapeLike(query.q)}%`);
    const placeholder = `$${params.length}`;
    conditions.push(
      `(empresa ILIKE ${placeholder} ESCAPE '\\' OR puesto ILIKE ${placeholder} ESCAPE '\\')`,
    );
  }

  if (query.cursor) {
    const cursor = decodeApplicationCursor(query.cursor);

    params.push(cursor.created_at);
    const createdAt = `$${params.length}`;
    params.push(cursor.id);
    const id = `$${params.length}`;

    conditions.push(
      `(date_trunc('milliseconds', created_at), id) < (${createdAt}::timestamptz, ${id}::uuid)`,
    );
  }

  // Se pide una fila de más para saber si hay página siguiente sin un COUNT.
  params.push(query.limit + 1);
  const limit = `$${params.length}`;

  const result = await pool.query<Application>(
    `SELECT ${COLUMNS}
     FROM applications
     WHERE ${conditions.join(' AND ')}
     ORDER BY date_trunc('milliseconds', created_at) DESC, id DESC
     LIMIT ${limit}`,
    params,
  );

  const hasMore = result.rows.length > query.limit;
  const applications = hasMore
    ? result.rows.slice(0, query.limit)
    : result.rows;
  const last = applications.at(-1);

  return {
    applications,
    nextCursor: hasMore && last ? encodeApplicationCursor(last) : null,
  };
}

/**
 * Detalle de una postulación con su historial de estados, del más antiguo
 * al más reciente.
 *
 * El historial viene acotado a los 100 eventos más recientes
 * (`DETAIL_EVENTS_LIMIT`): el detalle no debe crecer sin límite si alguien
 * cambia el estado muchas veces. Para el historial completo existe
 * `GET /applications/:id/events`, paginado.
 */
export async function getApplicationById(
  userId: string,
  id: string,
): Promise<{ application: Application; events: ApplicationEvent[] }> {
  const result = await pool.query<Application>(
    `SELECT ${COLUMNS} FROM applications WHERE id = $1 AND user_id = $2`,
    [id, userId],
  );

  const application = result.rows[0];

  if (!application) {
    throw new NotFoundError('Postulación no encontrada');
  }

  const events = await pool.query<ApplicationEvent>(
    `SELECT id, application_id, estado_anterior, estado_nuevo, nota, created_at
     FROM (
       SELECT id, application_id, estado_anterior, estado_nuevo, nota, created_at
       FROM application_events
       WHERE application_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT ${DETAIL_EVENTS_LIMIT}
     ) recientes
     ORDER BY created_at ASC, id ASC`,
    [id],
  );

  return { application, events: events.rows };
}

/**
 * Historial paginado de una postulación.
 *
 * Primero se comprueba el ownership: si la postulación no existe o es de otro
 * usuario, responde 404 aunque tampoco haya eventos que devolver.
 */
export async function listApplicationEvents(
  userId: string,
  applicationId: string,
  query: PaginationQuery,
): Promise<ListApplicationEventsResult> {
  await ensureApplicationOwned(userId, applicationId);

  const params: unknown[] = [applicationId];
  let cursorCondition = '';

  if (query.cursor) {
    const cursor = decodeCursor(query.cursor, 'bigint');

    params.push(cursor.value);
    const createdAt = `$${params.length}`;
    params.push(cursor.id);
    const id = `$${params.length}`;

    cursorCondition = `AND (date_trunc('milliseconds', created_at), id) > (${createdAt}::timestamptz, ${id}::bigint)`;
  }

  params.push(query.limit + 1);
  const limit = `$${params.length}`;

  const result = await pool.query<ApplicationEvent>(
    `SELECT id, application_id, estado_anterior, estado_nuevo, nota, created_at
     FROM application_events
     WHERE application_id = $1 ${cursorCondition}
     ORDER BY date_trunc('milliseconds', created_at) ASC, id ASC
     LIMIT ${limit}`,
    params,
  );

  const hasMore = result.rows.length > query.limit;
  const events = hasMore ? result.rows.slice(0, query.limit) : result.rows;
  const last = events.at(-1);

  return {
    events,
    nextCursor:
      hasMore && last ? encodeCursor(last.created_at, last.id) : null,
  };
}

/**
 * Actualiza campos editables.
 *
 * No toca `estado` (el schema lo rechaza) y no escribe el evento: eso solo pasa
 * por `changeApplicationStatus`.
 */
export async function updateApplication(
  userId: string,
  id: string,
  input: UpdateApplicationInput,
): Promise<Application> {
  const params: unknown[] = [id, userId];

  const { assignments, values } = buildUpdateSet(
    input,
    UPDATE_COLUMNS,
    params.length + 1,
  );

  params.push(...values);

  if (assignments.length === 0) {
    throw new BadRequestError('Envía al menos un campo para actualizar');
  }

  try {
    const result = await pool.query<Application>(
      `UPDATE applications
       SET ${assignments.join(', ')}
       WHERE id = $1 AND user_id = $2
       RETURNING ${COLUMNS}`,
      params,
    );

    const application = result.rows[0];

    if (!application) {
      throw new NotFoundError('Postulación no encontrada');
    }

    return application;
  } catch (error) {
    rethrowCheckViolation(
      error,
      'Datos inválidos para la postulación',
    );
  }
}

/**
 * Cambia el estado y registra el evento dentro de una transacción.
 *
 * `SELECT ... FOR UPDATE` bloquea la fila: si dos peticiones llegan a la vez,
 * la segunda espera y ve el estado que dejó la primera, así que los eventos no
 * se contradicen. Si el estado es el mismo, no se crea evento (idempotente).
 */
export async function changeApplicationStatus(
  userId: string,
  id: string,
  input: UpdateStatusInput,
): Promise<{ application: Application; event: ApplicationEvent | null }> {
  return withTransaction(async (client) => {
    const current = await client.query<{ estado: ApplicationEstado }>(
      `SELECT estado FROM applications
       WHERE id = $1 AND user_id = $2
       FOR UPDATE`,
      [id, userId],
    );

    const previous = current.rows[0];

    if (!previous) {
      throw new NotFoundError('Postulación no encontrada');
    }

    if (previous.estado === input.estado) {
      const same = await client.query<Application>(
        `SELECT ${COLUMNS} FROM applications WHERE id = $1`,
        [id],
      );

      return { application: same.rows[0]!, event: null };
    }

    const updated = await client.query<Application>(
      `UPDATE applications
       SET estado = $1,
           aplicado_en = COALESCE(
             aplicado_en,
             CASE WHEN $1 = 'aplicado' THEN CURRENT_DATE END
           )
       WHERE id = $2 AND user_id = $3
       RETURNING ${COLUMNS}`,
      [input.estado, id, userId],
    );

    const event = await client.query<ApplicationEvent>(
      `INSERT INTO application_events (
         application_id, estado_anterior, estado_nuevo, nota
       )
       VALUES ($1, $2, $3, $4)
       RETURNING id, application_id, estado_anterior, estado_nuevo, nota, created_at`,
      [id, previous.estado, input.estado, input.nota ?? null],
    );

    return { application: updated.rows[0]!, event: event.rows[0]! };
  });
}

/**
 * Escapa un valor para CSV (RFC 4180): si contiene comillas, comas o saltos
 * de línea se entrecomilla y cada comilla interna se duplica. Sin esto, una
 * nota con una coma rompería la fila entera en la planilla.
 *
 * Además neutraliza la inyección de fórmulas: si el texto (tras espacios
 * iniciales) empieza con `=`, `+`, `-`, `@`, `|` o `%`, Excel/Sheets lo
 * ejecutarían como fórmula al abrir el archivo. Se antepone una comilla
 * simple, que la planilla muestra como texto literal. Solo aplica a
 * valores de texto: un número negativo legítimo no es una fórmula.
 */
function csvEscape(value: string | number | Date | null): string {
  const text =
    value instanceof Date
      ? value.toISOString()
      : value === null
        ? ''
        : String(value);
  const safe =
    typeof value === 'string' && /^[=+\-@|%]/.test(text.trimStart())
      ? `'${text}`
      : text;

  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/**
 * Exporta todas las postulaciones del usuario como CSV.
 *
 * Sin paginación a propósito: es la descarga completa de los datos propios
 * (herramienta personal, volumen bajo) y partirla en páginas haría el
 * archivo incómodo. Orden cronológico ascendente, el de lectura natural de
 * una planilla. Solo datos del usuario autenticado.
 */
export async function exportApplicationsCsv(userId: string): Promise<string> {
  const result = await pool.query<Application>(
    `SELECT ${COLUMNS}
     FROM applications
     WHERE user_id = $1
     ORDER BY date_trunc('milliseconds', created_at) ASC, id ASC`,
    [userId],
  );

  const header = [
    'id',
    'empresa',
    'puesto',
    'url',
    'modalidad',
    'ubicacion',
    'salario_min',
    'salario_max',
    'moneda',
    'estado',
    'fuente',
    'notas',
    'aplicado_en',
    'job_posting_id',
    'created_at',
    'updated_at',
  ];

  const lines = result.rows.map((application) =>
    [
      application.id,
      application.empresa,
      application.puesto,
      application.url,
      application.modalidad,
      application.ubicacion,
      application.salario_min,
      application.salario_max,
      application.moneda,
      application.estado,
      application.fuente,
      application.notas,
      application.aplicado_en,
      application.job_posting_id,
      application.created_at,
      application.updated_at,
    ]
      .map(csvEscape)
      .join(','),
  );

  return [`${header.join(',')}`, ...lines].join('\r\n') + '\r\n';
}

/** Borra la postulación del usuario. El `ON DELETE CASCADE` limpia el resto. */
export async function deleteApplication(
  userId: string,
  id: string,
): Promise<void> {
  const result = await pool.query(
    'DELETE FROM applications WHERE id = $1 AND user_id = $2 RETURNING id',
    [id, userId],
  );

  if (result.rowCount === 0) {
    throw new NotFoundError('Postulación no encontrada');
  }
}
