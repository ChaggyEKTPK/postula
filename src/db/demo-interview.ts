import { randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import { isDemoEmail } from '../lib/demo.js';
import { hashPassword } from '../lib/password.js';
import { pool } from './pool.js';
import { assertDemoInterviewTarget } from './safety.js';
import { insertApplication, type ApplicationSeed } from './seed.js';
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
 * La inserción de postulaciones con historial reutiliza la del seed
 * (`insertApplication`) para no mantener dos implementaciones. Además trae
 * vacantes importadas (una borrador y otra ya convertida), documentos de
 * ejemplo y un checklist, para que la demo del portafolio pueda mostrar la
 * superficie completa de la API 1.6.0 sin pasos manuales previos.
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
  jobPostings: number;
  documents: number;
  checklistItems: number;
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

/**
 * Postulación demo con su historial ya cerrado y, si aplica, contacto/entrevista.
 *
 * Sus eventos usan `daysAgo` (antigüedad de cada evento); al insertar se
 * convierten a la forma del seed (`daysAfter` desde la creación) para
 * reutilizar `insertApplication` sin duplicar el INSERT con historial.
 */
type DemoApplicationSeed = {
  empresa: string;
  puesto: string;
  url: string;
  modalidad: string;
  ubicacion: string;
  salarioMin: number;
  salarioMax: number;
  moneda: string;
  fuente: string;
  notas: string;
  daysAgo: number;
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
  /** Documentos de ejemplo (CV/carta ya generados, listos para editar). */
  documents?: Array<{
    tipo: 'cv' | 'carta' | 'otro';
    titulo: string;
    contenido: string;
  }>;
  /** Pasos del checklist de ejemplo, en orden de listado. */
  checklist?: Array<{ texto: string; completado: boolean }>;
  /** Si es `true`, esta postulación nació de la vacante convertida del dataset. */
  fromConvertedPosting?: boolean;
};

/** Vacante importada del dataset: una borrador y otra ya convertida. */
type DemoJobPostingSeed = {
  url: string;
  title: string;
  company: string;
  location: string;
  modality: string;
  description: string;
  salaryMin: number;
  salaryMax: number;
  currency: string;
  employmentType: string;
  /** Antigüedad del borrador; también marca la conversión si la hubo. */
  daysAgo: number;
  /** Días desde hoy en que se convirtió; `null` si sigue siendo borrador. */
  convertedDaysAgo: number | null;
};

/**
 * Vacantes de ejemplo para la demo: la de Globex espeja su postulación
 * (misma URL) y figura convertida; la de Umbrella queda como borrador
 * recién importado, a la espera de convertirse desde la UI.
 */
const DEMO_JOB_POSTINGS: DemoJobPostingSeed[] = [
  {
    url: 'https://umbrella.example/jobs/backend-senior',
    title: 'Backend Senior (Node.js)',
    company: 'Umbrella',
    location: 'CDMX',
    modality: 'remoto',
    description:
      'Buscamos backend senior con Node.js, PostgreSQL y experiencia en APIs REST. Se ofrece trabajo remoto.',
    salaryMin: 50000,
    salaryMax: 65000,
    currency: 'MXN',
    employmentType: 'FULL_TIME',
    daysAgo: 1,
    convertedDaysAgo: null,
  },
  {
    url: 'https://globex.example/jobs/node',
    title: 'Node.js Developer',
    company: 'Globex',
    location: 'Guadalajara',
    modality: 'hibrido',
    description:
      'Desarrollo de servicios Node.js con TypeScript y PostgreSQL en equipo híbrido.',
    salaryMin: 40000,
    salaryMax: 55000,
    currency: 'MXN',
    employmentType: 'FULL_TIME',
    daysAgo: 12,
    convertedDaysAgo: 12,
  },
];

/** Dataset mínimo pero coherente para mostrar en una entrevista (3/1/1). */
const DEMO_APPLICATIONS: DemoApplicationSeed[] = [
  {
    empresa: 'Acme',
    puesto: 'Backend Developer',
    url: 'https://acme.example/jobs/backend',
    modalidad: 'remoto',
    ubicacion: 'CDMX',
    salarioMin: 35000,
    salarioMax: 45000,
    moneda: 'MXN',
    fuente: 'LinkedIn',
    notas: 'Postulación demo de entrevista.',
    daysAgo: 2,
    events: [
      { estado: 'guardada', nota: 'Vacante guardada para revisar con calma.', daysAgo: 2 },
      { estado: 'aplicado', nota: 'CV y carta enviados.', daysAgo: 1 },
    ],
    documents: [
      {
        tipo: 'cv',
        titulo: 'CV — Backend Developer',
        contenido: [
          'Backend Developer',
          'Acme',
          '',
          'Ubicación: CDMX · Modalidad: remoto',
          'Salario: 35000 – 45000 MXN',
          '',
          'Experiencia',
          '[Completa: empresas anteriores, logros medibles y herramientas usadas]',
          '',
          'Habilidades',
          '[Completa: lenguajes, frameworks y herramientas principales]',
          '',
        ].join('\n'),
      },
      {
        tipo: 'carta',
        titulo: 'Carta — Acme',
        contenido: [
          'Estimado equipo de Acme:',
          '',
          'Me permito postularme al puesto de Backend Developer (CDMX), en modalidad remoto.',
          '',
          '[Agrega aquí tu experiencia relevante para este puesto.]',
          '',
          'Atentamente,',
          'Demo Entrevista',
          '',
        ].join('\n'),
      },
    ],
  },
  {
    empresa: 'Globex',
    puesto: 'Node.js Developer',
    url: 'https://globex.example/jobs/node',
    modalidad: 'hibrido',
    ubicacion: 'Guadalajara',
    salarioMin: 40000,
    salarioMax: 55000,
    moneda: 'MXN',
    fuente: 'Referido',
    notas: 'Proceso demo con contacto y entrevista agendada.',
    daysAgo: 12,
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
    fromConvertedPosting: true,
    checklist: [
      { texto: 'Enviar CV y carta', completado: true },
      { texto: 'Preparar entrevista técnica', completado: false },
      { texto: 'Enviar correo de agradecimiento', completado: false },
    ],
  },
  {
    empresa: 'Initech',
    puesto: 'TypeScript Developer',
    url: 'https://initech.example/jobs/typescript',
    modalidad: 'remoto',
    ubicacion: 'Monterrey',
    salarioMin: 60000,
    salarioMax: 75000,
    moneda: 'MXN',
    fuente: 'LinkedIn',
    notas: 'Ejemplo de proceso completo hasta oferta.',
    daysAgo: 20,
    events: [
      { estado: 'guardada', nota: null, daysAgo: 20 },
      { estado: 'aplicado', nota: null, daysAgo: 18 },
      { estado: 'entrevista', nota: 'Entrevista con RH.', daysAgo: 12 },
      { estado: 'prueba', nota: 'Prueba técnica enviada.', daysAgo: 7 },
      { estado: 'oferta', nota: 'Oferta recibida por correo.', daysAgo: 1 },
    ],
  },
];

/**
 * Convierte la semilla demo (eventos por antigüedad) a la forma del seed
 * (`daysAfter` = días desde la creación de la postulación).
 *
 * `insertApplication` deriva `aplicado_en` del primer evento `aplicado`,
 * así que no hace falta declararlo aparte.
 */
function toApplicationSeed(seed: DemoApplicationSeed): ApplicationSeed {
  return {
    empresa: seed.empresa,
    puesto: seed.puesto,
    url: seed.url,
    modalidad: seed.modalidad as ApplicationSeed['modalidad'],
    ubicacion: seed.ubicacion,
    salario_min: seed.salarioMin,
    salario_max: seed.salarioMax,
    moneda: seed.moneda,
    fuente: seed.fuente,
    notas: seed.notas,
    daysAgo: seed.daysAgo,
    events: seed.events.map((event) => ({
      estado: event.estado as ApplicationSeed['events'][number]['estado'],
      daysAfter: seed.daysAgo - event.daysAgo,
      nota: event.nota ?? undefined,
    })),
  };
}

/** Inserta una vacante importada del dataset y devuelve su id. */
async function insertDemoJobPosting(
  client: PoolClient,
  userId: string,
  seed: DemoJobPostingSeed,
): Promise<string> {
  const result = await client.query<{ id: string }>(
    `INSERT INTO job_postings (
       user_id, url, final_url, title, company, location, modality,
       employment_type, description, salary_min, salary_max, currency,
       posted_at, origin, converted_at, created_at
     )
     VALUES (
       $1, $2, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
       now() - make_interval(days => $12::int),
       'json-ld',
       CASE WHEN $13::int IS NULL THEN NULL
            ELSE now() - make_interval(days => $13::int) END,
       now() - make_interval(days => $12::int)
     )
     RETURNING id`,
    [
      userId,
      seed.url,
      seed.title,
      seed.company,
      seed.location,
      seed.modality,
      seed.employmentType,
      seed.description,
      seed.salaryMin,
      seed.salaryMax,
      seed.currency,
      seed.daysAgo,
      seed.convertedDaysAgo,
    ],
  );

  return result.rows[0]!.id;
}

/** Inserta el contacto y la entrevista opcionales de una postulación demo ya creada. */
async function insertDemoExtras(
  client: PoolClient,
  applicationId: string,
  seed: DemoApplicationSeed,
): Promise<void> {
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

  // Documentos y checklist de ejemplo (postulación asistida, Fase 3).
  for (const document of seed.documents ?? []) {
    await client.query(
      `INSERT INTO application_documents (application_id, tipo, titulo, contenido)
       VALUES ($1, $2, $3, $4)`,
      [applicationId, document.tipo, document.titulo, document.contenido],
    );
  }

  let orden = 0;

  for (const item of seed.checklist ?? []) {
    await client.query(
      `INSERT INTO application_checklist_items (application_id, texto, completado, orden)
       VALUES ($1, $2, $3, $4)`,
      [applicationId, item.texto, item.completado, orden],
    );
    orden += 1;
  }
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
    jobPostings: DEMO_JOB_POSTINGS.length,
    documents: DEMO_APPLICATIONS.reduce(
      (total, seed) => total + (seed.documents?.length ?? 0),
      0,
    ),
    checklistItems: DEMO_APPLICATIONS.reduce(
      (total, seed) => total + (seed.checklist?.length ?? 0),
      0,
    ),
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

    // Primero las vacantes: la convertida debe existir para enlazarla a su
    // postulación (Globex) por `job_posting_id`.
    const postingIds = new Map<string, string>();

    for (const posting of DEMO_JOB_POSTINGS) {
      const id = await insertDemoJobPosting(client, userId, posting);
      postingIds.set(posting.url, id);
    }

    for (const seed of DEMO_APPLICATIONS) {
      const applicationId = await insertApplication(
        client,
        userId,
        toApplicationSeed(seed),
        seed.fromConvertedPosting
          ? (postingIds.get('https://globex.example/jobs/node') ?? null)
          : null,
      );

      await insertDemoExtras(client, applicationId, seed);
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
