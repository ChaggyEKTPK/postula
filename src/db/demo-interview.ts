import { randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import { isDemoEmail } from '../lib/demo.js';
import { hashPassword } from '../lib/password.js';
import { pool } from './pool.js';
import { assertDemoInterviewTarget } from './safety.js';
import { withTransaction } from './transaction.js';

/**
 * Cuenta demo para entrevistas de trabajo, en producción.
 *
 * Es una cuenta compartida que el dueño genera antes de una entrevista y
 * borra al terminar, con el script `db:demo-interview` (ver el CLI en
 * `demo-interview-cli.ts`). No es un endpoint: nadie puede crearla por API.
 *
 * Recrearla borra la cuenta anterior y crea otra con id nuevo, así que los
 * tokens de la sesión anterior dejan de servir en cuanto existe el reset
 * (requireAuth comprueba que la cuenta siga existiendo).
 *
 * El dataset es pequeño y con fechas relativas a hoy, para que las
 * estadísticas e historial se vean coherentes cualquier día que se genere.
 */

/** Correo fijo de la cuenta demo de entrevista. */
export const DEMO_INTERVIEW_EMAIL = 'entrevista@demo.postula.local';

export type DemoInterviewCreateOptions = {
  /** Correo destino; debe terminar en el dominio demo. Por defecto, la cuenta de entrevista. */
  email?: string;
  /** Contraseña en texto plano; si se omite se genera una aleatoria y se devuelve una sola vez. */
  password?: string;
  /** Nombre visible de la cuenta. */
  nombre?: string;
  /** Si es `true`, no escribe nada: solo indica si la cuenta ya existe. */
  dryRun?: boolean;
  /** Si es `true` (CLI), exige el entorno de producción completo; en tests queda en local. */
  productionOnly?: boolean;
};

export type DemoInterviewCreateResult = {
  email: string;
  /** Id de la cuenta creada o recreada; `null` en dry-run. */
  userId: string | null;
  /** Contraseña generada, solo cuando no se pasó una y no es dry-run. */
  generatedPassword: string | null;
  dryRun: boolean;
  /** Si ya existía una cuenta con ese correo (fue reemplazada). */
  existed: boolean;
  applications: number;
  contacts: number;
  interviews: number;
};

export type DemoInterviewDeleteOptions = {
  /** Correo a borrar; debe terminar en el dominio demo. */
  email?: string;
  /** Si es `true`, no borra: solo indica si la cuenta existe. */
  dryRun?: boolean;
  /** Si es `true` (CLI), exige el entorno de producción completo; en tests queda en local. */
  productionOnly?: boolean;
};

export type DemoInterviewDeleteResult = {
  email: string;
  dryRun: boolean;
  deleted: boolean;
  existed: boolean;
};

/** Evento del historial demo; `daysAgo` cuenta desde hoy hacia atrás. */
type DemoEventSeed = {
  estado: string;
  nota: string | null;
  daysAgo: number;
};

/** Postulación demo con su historial ya cerrado y, si aplica, contacto/entrevista. */
type DemoApplicationSeed = {
  empresa: string;
  puesto: string;
  modalidad: string;
  ubicacion: string;
  salarioMin: number;
  salarioMax: number;
  moneda: string;
  fuente: string;
  notas: string;
  daysAgo: number;
  /** Días atrás en que quedó `aplicado`; `null` si aún no aplica. */
  appliedDaysAgo: number | null;
  events: DemoEventSeed[];
  contact?: {
    nombre: string;
    rol: string;
    email: string;
  };
  interview?: {
    etapa: string;
    /** Días desde hoy: positivo = entrevista futura. */
    daysFromNow: number;
    modalidad: string;
    entrevistador: string;
  };
};

/** Dataset mínimo pero coherente para mostrar en una entrevista (3/1/1). */
const DEMO_APPLICATIONS: DemoApplicationSeed[] = [
  {
    empresa: 'Acme',
    puesto: 'Backend Developer',
    modalidad: 'remoto',
    ubicacion: 'CDMX',
    salarioMin: 35000,
    salarioMax: 45000,
    moneda: 'MXN',
    fuente: 'LinkedIn',
    notas: 'Postulación demo de entrevista.',
    daysAgo: 2,
    appliedDaysAgo: 1,
    events: [
      { estado: 'guardada', nota: 'Vacante guardada para revisar con calma.', daysAgo: 2 },
      { estado: 'aplicado', nota: 'CV y carta enviados.', daysAgo: 1 },
    ],
  },
  {
    empresa: 'Globex',
    puesto: 'Node.js Developer',
    modalidad: 'hibrido',
    ubicacion: 'Guadalajara',
    salarioMin: 40000,
    salarioMax: 55000,
    moneda: 'MXN',
    fuente: 'Referido',
    notas: 'Proceso demo con contacto y entrevista agendada.',
    daysAgo: 12,
    appliedDaysAgo: 10,
    events: [
      { estado: 'guardada', nota: 'Guardada desde el portal de la empresa.', daysAgo: 12 },
      { estado: 'aplicado', nota: 'Aplicación enviada.', daysAgo: 10 },
      { estado: 'entrevista', nota: 'Invitación a entrevista técnica.', daysAgo: 3 },
    ],
    contact: {
      nombre: 'Ana López',
      rol: 'Reclutadora',
      email: 'ana@globex.example',
    },
    interview: {
      etapa: 'Técnica',
      daysFromNow: 3,
      modalidad: 'videollamada',
      entrevistador: 'Equipo backend',
    },
  },
  {
    empresa: 'Initech',
    puesto: 'TypeScript Developer',
    modalidad: 'remoto',
    ubicacion: 'Monterrey',
    salarioMin: 60000,
    salarioMax: 75000,
    moneda: 'MXN',
    fuente: 'LinkedIn',
    notas: 'Ejemplo de proceso completo hasta oferta.',
    daysAgo: 20,
    appliedDaysAgo: 18,
    events: [
      { estado: 'guardada', nota: null, daysAgo: 20 },
      { estado: 'aplicado', nota: null, daysAgo: 18 },
      { estado: 'entrevista', nota: 'Entrevista con RH.', daysAgo: 12 },
      { estado: 'prueba', nota: 'Prueba técnica enviada.', daysAgo: 7 },
      { estado: 'oferta', nota: 'Oferta recibida por correo.', daysAgo: 1 },
    ],
  },
];

/** Inserta una postulación demo con su historial, contacto y entrevista si los trae la semilla. */
async function insertDemoApplication(
  client: PoolClient,
  userId: string,
  seed: DemoApplicationSeed,
): Promise<string> {
  const lastEvent = seed.events.at(-1);
  const lastDaysAgo = seed.events.reduce(
    (min, event) => Math.min(min, event.daysAgo),
    seed.daysAgo,
  );

  if (!lastEvent) {
    throw new Error(`La postulación demo de ${seed.empresa} no tiene eventos`);
  }

  const result = await client.query<{ id: string }>(
    `INSERT INTO applications (
       user_id, empresa, puesto, url, modalidad, ubicacion,
       salario_min, salario_max, moneda, estado, fuente, notas,
       aplicado_en, created_at, updated_at
     )
     VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
       CASE WHEN $13::int IS NULL THEN NULL ELSE CURRENT_DATE - $13::int END,
       now() - make_interval(days => $14::int),
       now() - make_interval(days => $15::int)
     )
     RETURNING id`,
    [
      userId,
      seed.empresa,
      seed.puesto,
      null,
      seed.modalidad,
      seed.ubicacion,
      seed.salarioMin,
      seed.salarioMax,
      seed.moneda,
      lastEvent.estado,
      seed.fuente,
      seed.notas,
      seed.appliedDaysAgo,
      seed.daysAgo,
      lastDaysAgo,
    ],
  );

  const applicationId = result.rows[0]!.id;
  let previous: string | null = null;

  for (const event of seed.events) {
    await client.query(
      `INSERT INTO application_events (
         application_id, estado_anterior, estado_nuevo, nota, created_at
       )
       VALUES ($1, $2, $3, $4, now() - make_interval(days => $5::int))`,
      [applicationId, previous, event.estado, event.nota, event.daysAgo],
    );

    previous = event.estado;
  }

  if (seed.contact) {
    await client.query(
      `INSERT INTO contacts (application_id, nombre, rol, email)
       VALUES ($1, $2, $3, $4)`,
      [applicationId, seed.contact.nombre, seed.contact.rol, seed.contact.email],
    );
  }

  if (seed.interview) {
    await client.query(
      `INSERT INTO interviews (
         application_id, etapa, fecha, modalidad, entrevistador, resultado
       )
       VALUES ($1, $2, now() + make_interval(days => $3::int), $4, $5, 'pendiente')`,
      [
        applicationId,
        seed.interview.etapa,
        seed.interview.daysFromNow,
        seed.interview.modalidad,
        seed.interview.entrevistador,
      ],
    );
  }

  return applicationId;
}

/**
 * Crea o recrea la cuenta demo de entrevista con su dataset mínimo.
 *
 * Si el correo ya existe, lo reemplaza por completo (la cascada borra sus
 * datos anteriores) dentro de una transacción, junto con la cuenta nueva.
 * En `dryRun` no escribe nada.
 */
export async function createDemoInterviewAccount(
  options: DemoInterviewCreateOptions = {},
): Promise<DemoInterviewCreateResult> {
  const email = (options.email ?? DEMO_INTERVIEW_EMAIL).toLowerCase();

  if (!isDemoEmail(email)) {
    throw new Error(
      `La cuenta demo debe usar el dominio @demo.postula.local: ${email}`,
    );
  }

  assertDemoInterviewTarget(
    'La generación de la cuenta demo de entrevista',
    options.productionOnly ?? false,
  );

  const planned = {
    applications: DEMO_APPLICATIONS.length,
    contacts: DEMO_APPLICATIONS.filter((seed) => seed.contact).length,
    interviews: DEMO_APPLICATIONS.filter((seed) => seed.interview).length,
  };

  if (options.dryRun) {
    const existing = await pool.query(
      'SELECT 1 FROM users WHERE lower(email) = lower($1)',
      [email],
    );

    return {
      email,
      userId: null,
      generatedPassword: null,
      dryRun: true,
      existed: (existing.rowCount ?? 0) > 0,
      ...planned,
    };
  }

  const providedPassword = options.password ?? null;
  const generatedPassword =
    providedPassword ?? `Demo-${randomBytes(18).toString('base64url')}`;

  // El hash (bcrypt) se calcula antes de abrir la transacción para no
  // retener una conexión mientras consume CPU.
  const passwordHash = await hashPassword(generatedPassword);

  const created = await withTransaction(async (client) => {
    const previous = await client.query<{ id: string }>(
      `DELETE FROM users WHERE lower(email) = lower($1) RETURNING id`,
      [email],
    );

    const inserted = await client.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, nombre)
       VALUES ($1, $2, $3)
       RETURNING id`,
      [email, passwordHash, options.nombre ?? 'Demo Entrevista'],
    );

    const userId = inserted.rows[0]!.id;

    for (const seed of DEMO_APPLICATIONS) {
      await insertDemoApplication(client, userId, seed);
    }

    return { userId, existed: (previous.rowCount ?? 0) > 0 };
  });

  return {
    email,
    userId: created.userId,
    generatedPassword: providedPassword ? null : generatedPassword,
    dryRun: false,
    existed: created.existed,
    ...planned,
  };
}

/**
 * Borra la cuenta demo de entrevista y, en cascada, todos sus datos.
 *
 * Es el cierre tras la entrevista (lo ejecuta el dueño con el CLI): los
 * tokens de esa cuenta dejan de funcionar porque `requireAuth` ya no la
 * encuentra. En `dryRun` no borra nada.
 */
export async function deleteDemoInterviewAccount(
  options: DemoInterviewDeleteOptions = {},
): Promise<DemoInterviewDeleteResult> {
  const email = (options.email ?? DEMO_INTERVIEW_EMAIL).toLowerCase();

  if (!isDemoEmail(email)) {
    throw new Error(
      `La cuenta demo debe usar el dominio @demo.postula.local: ${email}`,
    );
  }

  assertDemoInterviewTarget(
    'El borrado de la cuenta demo de entrevista',
    options.productionOnly ?? false,
  );

  if (options.dryRun) {
    const existing = await pool.query(
      'SELECT 1 FROM users WHERE lower(email) = lower($1)',
      [email],
    );

    return {
      email,
      dryRun: true,
      deleted: false,
      existed: (existing.rowCount ?? 0) > 0,
    };
  }

  const result = await pool.query(
    'DELETE FROM users WHERE lower(email) = lower($1) RETURNING email',
    [email],
  );

  const deleted = (result.rowCount ?? 0) > 0;

  return { email, dryRun: false, deleted, existed: deleted };
}
