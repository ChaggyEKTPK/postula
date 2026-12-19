import type { PoolClient } from 'pg';
import { pool } from '../../db/pool.js';
import { withTransaction } from '../../db/transaction.js';
import {
  DEMO_MAX_DOCUMENTS_PER_APPLICATION,
} from '../../lib/demo.js';
import { isDemoUser } from '../../db/demo.js';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
} from '../../lib/errors.js';
import { ensureApplicationOwned } from '../../db/ownership.js';
import { decodeCursor, encodeCursor } from '../../lib/pagination.js';
import type { PaginationQuery } from '../../lib/pagination.js';
import type {
  CreateDocumentInput,
  DocumentTipo,
  UpdateDocumentInput,
} from './schemas.js';

/**
 * Lógica de negocio de documentos de la postulación asistida.
 *
 * Ownership en dos niveles, igual que contactos: el documento pertenece a
 * una postulación y la postulación al usuario. Cualquier combinación que
 * no cumpla responde 404.
 *
 * El contenido inicial lo genera el servidor con plantillas deterministas
 * (`buildDocumentTemplate`) desde los datos ya guardados de la postulación
 * —y la descripción de la vacante si vino de una importación—. Sin IA y sin
 * inventar experiencia: los huecos personales quedan como marcadores
 * `[Completa: …]` para que la persona los rellene al editar.
 */

const COLUMNS = `id, application_id, tipo, titulo, contenido, created_at, updated_at`;

/** Columnas de una versión anterior (snapshot inmutable). */
const VERSION_COLUMNS = `id, document_id, titulo, contenido, created_at`;

/** Largo máximo del extracto de la vacante que entra en la carta. */
const EXCERPT_MAX = 1200;

/**
 * Snapshots retenidas por documento.
 *
 * Cada edición guarda una copia completa del contenido anterior (hasta
 * 20_000 caracteres); sin tope, editar en bucle llenaría la base de datos.
 * Se conservan las 10 más recientes: suficiente para deshacer errores
 * recientes sin acumular historial infinito.
 */
const MAX_DOCUMENT_VERSIONS_RETAINED = 10;

export type Document = {
  id: string;
  application_id: string;
  tipo: DocumentTipo;
  titulo: string;
  contenido: string;
  created_at: Date;
  updated_at: Date;
};

export type ListDocumentsResult = {
  documents: Document[];
  nextCursor: string | null;
};

/** Snapshot anterior de un documento: nunca se edita, solo se restaura. */
export type DocumentVersion = {
  id: string;
  document_id: string;
  titulo: string;
  contenido: string;
  created_at: Date;
};

export type ListDocumentVersionsResult = {
  versions: DocumentVersion[];
  nextCursor: string | null;
};

/** Datos de la postulación que alimentan las plantillas. */
export type TemplateData = {
  empresa: string;
  puesto: string;
  url: string | null;
  modalidad: string | null;
  ubicacion: string | null;
  salario_min: number | null;
  salario_max: number | null;
  moneda: string;
  notas: string | null;
};

/** Texto de salario para las plantillas, o «a convenir» si no hay datos. */
function salaryText(datos: TemplateData): string {
  if (datos.salario_min !== null && datos.salario_max !== null) {
    return `${datos.salario_min} – ${datos.salario_max} ${datos.moneda}`;
  }

  if (datos.salario_min !== null) {
    return `desde ${datos.salario_min} ${datos.moneda}`;
  }

  // Solo hay máximo guardado: se muestra como techo en vez de perder el
  // dato diciendo «a convenir».
  if (datos.salario_max !== null) {
    return `hasta ${datos.salario_max} ${datos.moneda}`;
  }

  return 'a convenir';
}

/** Datos del perfil profesional que alimentan las plantillas, si existen. */
export type TemplateProfile = {
  titulo: string | null;
  resumen: string | null;
  experiencia: string | null;
  habilidades: string | null;
  formacion: string | null;
  ubicacion: string | null;
  telefono: string | null;
  enlace_portafolio: string | null;
};

/** Extracto recortado de un texto largo, para no copiar la vacante entera. */
function excerpt(text: string | null | undefined): string | null {
  if (!text) {
    return null;
  }

  const trimmed = text.trim();

  if (trimmed === '') {
    return null;
  }

  return trimmed.length > EXCERPT_MAX
    ? `${trimmed.slice(0, EXCERPT_MAX)}…`
    : trimmed;
}

/**
 * Genera el borrador inicial de un documento desde los datos guardados.
 *
 * Pura y determinista: mismos datos, mismo texto. `extra` es la descripción
 * de la vacante de origen (si la postulación nació de una importación) y
 * `nombreUsuario` firma la carta cuando se conoce. Para `otro` devuelve
 * cadena vacía: ese documento empieza en blanco.
 */
export function buildDocumentTemplate(
  tipo: DocumentTipo,
  datos: TemplateData,
  extra?: string | null,
  nombreUsuario?: string | null,
  // Perfil profesional (Fase 4): si existe, sus secciones reemplazan los
  // marcadores `[Completa: …]`; sin perfil o sin campo, queda el marcador.
  perfil?: TemplateProfile | null,
): string {
  if (tipo === 'otro') {
    return '';
  }

  const vacante = excerpt(extra) ?? excerpt(datos.notas);
  const lineasVacante = vacante
    ? [
        '',
        `La vacante indica: ${vacante}`,
        '',
      ]
    : [];

  if (tipo === 'cv') {
    return [
      datos.puesto,
      datos.empresa,
      ...(perfil?.titulo ? [perfil.titulo] : []),
      '',
      `Ubicación: ${perfil?.ubicacion ?? datos.ubicacion ?? '—'} · Modalidad: ${datos.modalidad ?? '—'}`,
      `Salario: ${salaryText(datos)}`,
      `Enlace: ${datos.url ?? '—'}`,
      ...(perfil?.telefono ? [`Teléfono: ${perfil.telefono}`] : []),
      ...(perfil?.enlace_portafolio
        ? [`Portafolio: ${perfil.enlace_portafolio}`]
        : []),
      '',
      'Extracto / notas',
      datos.notas ?? '—',
      ...lineasVacante,
      ...(perfil?.resumen ? ['Perfil', perfil.resumen, ''] : []),
      'Experiencia',
      perfil?.experiencia ??
        '[Completa: empresas anteriores, logros medibles y herramientas usadas]',
      '',
      'Habilidades',
      perfil?.habilidades ??
        '[Completa: lenguajes, frameworks y herramientas principales]',
      '',
      'Formación',
      perfil?.formacion ?? '[Completa: título, institución y año]',
      '',
    ].join('\n');
  }

  return [
    `Estimado equipo de ${datos.empresa}:`,
    '',
    `Me permito postularme al puesto de ${datos.puesto}` +
      `${datos.ubicacion ? ` (${datos.ubicacion})` : ''}` +
      `${datos.modalidad ? `, en modalidad ${datos.modalidad}` : ''}.`,
    ...lineasVacante,
    perfil?.resumen ??
      perfil?.experiencia ??
      '[Agrega aquí tu experiencia relevante para este puesto: logros, herramientas y resultados medibles.]',
    '',
    'Quedo atento a la posibilidad de conversar sobre cómo puedo aportar al equipo.',
    '',
    'Atentamente,',
    nombreUsuario ?? '[Tu nombre]',
    '',
  ].join('\n');
}

/**
 * Lista los documentos de una postulación del usuario, del más antiguo al
 * más nuevo, con paginación keyset (`limit`/`cursor`).
 */
export async function listDocuments(
  userId: string,
  applicationId: string,
  query: PaginationQuery,
): Promise<ListDocumentsResult> {
  await ensureApplicationOwned(userId, applicationId);

  const params: unknown[] = [applicationId];
  let cursorCondition = '';

  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);

    params.push(cursor.value);
    const createdAt = `$${params.length}`;
    params.push(cursor.id);
    const id = `$${params.length}`;

    cursorCondition = `AND (date_trunc('milliseconds', created_at), id) > (${createdAt}::timestamptz, ${id}::uuid)`;
  }

  params.push(query.limit + 1);
  const limit = `$${params.length}`;

  const result = await pool.query<Document>(
    `SELECT ${COLUMNS}
     FROM application_documents
     WHERE application_id = $1 ${cursorCondition}
     ORDER BY date_trunc('milliseconds', created_at) ASC, id ASC
     LIMIT ${limit}`,
    params,
  );

  const hasMore = result.rows.length > query.limit;
  const documents = hasMore ? result.rows.slice(0, query.limit) : result.rows;
  const last = documents.at(-1);

  return {
    documents,
    nextCursor:
      hasMore && last ? encodeCursor(last.created_at, last.id) : null,
  };
}

/**
 * Crea un documento: el `contenido` enviado manda; si no viene, se genera
 * la plantilla del tipo desde los datos de la postulación.
 *
 * La postulación se lee ya filtrada por usuario, así que una ajena responde
 * 404 igual que una inexistente, y de paso salen los datos de la plantilla.
 */
export async function createDocument(
  userId: string,
  applicationId: string,
  input: CreateDocumentInput,
): Promise<Document> {
  const application = await pool.query<
    TemplateData & { job_posting_id: string | null }
  >(
    `SELECT empresa, puesto, url, modalidad, ubicacion,
            salario_min, salario_max, moneda, notas, job_posting_id
     FROM applications
     WHERE id = $1 AND user_id = $2`,
    [applicationId, userId],
  );

  const datos = application.rows[0];

  if (!datos) {
    throw new NotFoundError('Postulación no encontrada');
  }

  if (await isDemoUser(userId)) {
    const count = await pool.query<{ total: number }>(
      'SELECT COUNT(*)::int AS total FROM application_documents WHERE application_id = $1',
      [applicationId],
    );

    if (count.rows[0]!.total >= DEMO_MAX_DOCUMENTS_PER_APPLICATION) {
      throw new ForbiddenError(
        `La cuenta demo alcanzó el máximo de ${DEMO_MAX_DOCUMENTS_PER_APPLICATION} documentos por postulación`,
      );
    }
  }

  let contenido = input.contenido;

  if (contenido === undefined) {
    let descripcionVacante: string | null = null;

    if (datos.job_posting_id) {
      const posting = await pool.query<{ description: string | null }>(
        'SELECT description FROM job_postings WHERE id = $1 AND user_id = $2',
        [datos.job_posting_id, userId],
      );

      descripcionVacante = posting.rows[0]?.description ?? null;
    }

    let nombreUsuario: string | null = null;

    if (input.tipo === 'carta') {
      const user = await pool.query<{ nombre: string }>(
        'SELECT nombre FROM users WHERE id = $1',
        [userId],
      );

      nombreUsuario = user.rows[0]?.nombre ?? null;
    }

    // Perfil profesional (Fase 4): si el usuario lo completó, sus secciones
    // alimentan la plantilla; si no existe fila, quedan los marcadores.
    let perfil: TemplateProfile | null = null;

    if (input.tipo === 'cv' || input.tipo === 'carta') {
      const own = await pool.query<TemplateProfile>(
        `SELECT titulo, resumen, experiencia, habilidades, formacion,
                ubicacion, telefono, enlace_portafolio
         FROM profiles WHERE user_id = $1`,
        [userId],
      );

      perfil = own.rows[0] ?? null;
    }

    contenido = buildDocumentTemplate(
      input.tipo,
      datos,
      descripcionVacante,
      nombreUsuario,
      perfil,
    );
  }

  const titulo =
    input.titulo ??
    (input.tipo === 'cv'
      ? `CV — ${datos.puesto}`
      : input.tipo === 'carta'
        ? `Carta — ${datos.empresa}`
        : 'Documento');

  const result = await pool.query<Document>(
    `INSERT INTO application_documents (application_id, tipo, titulo, contenido)
     VALUES ($1, $2, $3, $4)
     RETURNING ${COLUMNS}`,
    [applicationId, input.tipo, titulo, contenido],
  );

  return result.rows[0]!;
}

/**
 * Borra las snapshots más viejas del documento, dejando solo las
 * `MAX_DOCUMENT_VERSIONS_RETAINED` más recientes. Se llama dentro de la
 * misma transacción que crea la snapshot nueva, para que la poda nunca
 * quede a medias si la edición falla.
 */
async function pruneOldDocumentVersions(
  client: PoolClient,
  documentId: string,
): Promise<void> {
  await client.query(
    `DELETE FROM application_document_versions
     WHERE document_id = $1
       AND id NOT IN (
         SELECT id FROM application_document_versions
         WHERE document_id = $1
         ORDER BY created_at DESC, id DESC
         LIMIT $2
       )`,
    [documentId, MAX_DOCUMENT_VERSIONS_RETAINED],
  );
}

/**
 * Actualiza título y/o contenido de un documento, guardando antes la
 * versión anterior como snapshot.
 *
 * Todo en una transacción con el documento bloqueado (`FOR UPDATE`): si el
 * nuevo estado es igual al actual no se crea versión (no es un cambio) y
 * se devuelve tal cual. El ownership se comprueba en la misma consulta;
 * ajeno o inexistente responde 404 sin filtrar el motivo.
 */
export async function updateDocument(
  userId: string,
  applicationId: string,
  documentId: string,
  input: UpdateDocumentInput,
): Promise<Document> {
  if (input.titulo === undefined && input.contenido === undefined) {
    throw new BadRequestError('Envía al menos un campo para actualizar');
  }

  return withTransaction(async (client) => {
    const currentResult = await client.query<Document>(
      `SELECT ${COLUMNS}
       FROM application_documents
       WHERE id = $1
         AND application_id = $2
         AND EXISTS (
           SELECT 1 FROM applications
           WHERE id = $2 AND user_id = $3
         )
       FOR UPDATE`,
      [documentId, applicationId, userId],
    );

    const current = currentResult.rows[0];

    if (!current) {
      throw new NotFoundError('Documento no encontrado');
    }

    const titulo = input.titulo ?? current.titulo;
    const contenido = input.contenido ?? current.contenido;

    if (titulo === current.titulo && contenido === current.contenido) {
      return current;
    }

    await client.query(
      `INSERT INTO application_document_versions (document_id, titulo, contenido)
       VALUES ($1, $2, $3)`,
      [current.id, current.titulo, current.contenido],
    );
    await pruneOldDocumentVersions(client, current.id);

    const updated = await client.query<Document>(
      `UPDATE application_documents
       SET titulo = $2, contenido = $3
       WHERE id = $1
       RETURNING ${COLUMNS}`,
      [current.id, titulo, contenido],
    );

    return updated.rows[0]!;
  });
}

/**
 * Lista las versiones anteriores de un documento, de la más reciente a la
 * más antigua, con paginación keyset descendente.
 */
export async function listDocumentVersions(
  userId: string,
  applicationId: string,
  documentId: string,
  query: PaginationQuery,
): Promise<ListDocumentVersionsResult> {
  await ensureApplicationOwned(userId, applicationId);

  const document = await pool.query(
    'SELECT 1 FROM application_documents WHERE id = $1 AND application_id = $2',
    [documentId, applicationId],
  );

  if ((document.rowCount ?? 0) === 0) {
    throw new NotFoundError('Documento no encontrado');
  }

  const params: unknown[] = [documentId];
  let cursorCondition = '';

  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);

    params.push(cursor.value);
    const createdAt = `$${params.length}`;
    params.push(cursor.id);
    const id = `$${params.length}`;

    cursorCondition = `AND (date_trunc('milliseconds', created_at), id) < (${createdAt}::timestamptz, ${id}::uuid)`;
  }

  params.push(query.limit + 1);
  const limit = `$${params.length}`;

  const result = await pool.query<DocumentVersion>(
    `SELECT ${VERSION_COLUMNS}
     FROM application_document_versions
     WHERE document_id = $1 ${cursorCondition}
     ORDER BY date_trunc('milliseconds', created_at) DESC, id DESC
     LIMIT ${limit}`,
    params,
  );

  const hasMore = result.rows.length > query.limit;
  const versions = hasMore ? result.rows.slice(0, query.limit) : result.rows;
  const last = versions.at(-1);

  return {
    versions,
    nextCursor:
      hasMore && last ? encodeCursor(last.created_at, last.id) : null,
  };
}

/**
 * Restaura una versión anterior como contenido vigente.
 *
 * El estado que reemplaza queda a su vez como snapshot nueva, así que
 * restaurar también es reversible: la versión que se acaba de dejar se
 * puede volver a aplicar desde el historial. Si el documento ya está como
 * la versión pedida, no se crea snapshot ni se toca nada.
 */
export async function restoreDocumentVersion(
  userId: string,
  applicationId: string,
  documentId: string,
  versionId: string,
): Promise<Document> {
  return withTransaction(async (client) => {
    const currentResult = await client.query<Document>(
      `SELECT ${COLUMNS}
       FROM application_documents
       WHERE id = $1
         AND application_id = $2
         AND EXISTS (
           SELECT 1 FROM applications
           WHERE id = $2 AND user_id = $3
         )
       FOR UPDATE`,
      [documentId, applicationId, userId],
    );

    const current = currentResult.rows[0];

    if (!current) {
      throw new NotFoundError('Documento no encontrado');
    }

    const versionResult = await client.query<DocumentVersion>(
      `SELECT ${VERSION_COLUMNS}
       FROM application_document_versions
       WHERE id = $1 AND document_id = $2`,
      [versionId, documentId],
    );

    const version = versionResult.rows[0];

    if (!version) {
      throw new NotFoundError('Versión no encontrada');
    }

    if (
      version.titulo === current.titulo &&
      version.contenido === current.contenido
    ) {
      return current;
    }

    await client.query(
      `INSERT INTO application_document_versions (document_id, titulo, contenido)
       VALUES ($1, $2, $3)`,
      [current.id, current.titulo, current.contenido],
    );
    await pruneOldDocumentVersions(client, current.id);

    const restored = await client.query<Document>(
      `UPDATE application_documents
       SET titulo = $2, contenido = $3
       WHERE id = $1
       RETURNING ${COLUMNS}`,
      [current.id, version.titulo, version.contenido],
    );

    return restored.rows[0]!;
  });
}

/** Borra un documento de una postulación del usuario (404 si no era suyo). */
export async function deleteDocument(
  userId: string,
  applicationId: string,
  documentId: string,
): Promise<void> {
  const result = await pool.query(
    `DELETE FROM application_documents
     WHERE id = $1
       AND application_id = $2
       AND EXISTS (
         SELECT 1 FROM applications
         WHERE id = $2 AND user_id = $3
       )`,
    [documentId, applicationId, userId],
  );

  if (result.rowCount === 0) {
    throw new NotFoundError('Documento no encontrado');
  }
}
