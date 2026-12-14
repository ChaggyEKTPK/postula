import type { PoolClient } from 'pg';
import { hashPassword } from '../lib/password.js';
import { ESTADOS } from '../modules/applications/schemas.js';
import { pool } from './pool.js';
import { assertLocalDatabase } from './safety.js';

/**
 * Datos demo para desarrollo.
 *
 * El seed nunca debe ejecutarse en producción ni contra una base remota: crea
 * un usuario y un conjunto de postulaciones que alterarían los agregados
 * públicos. Las guardas viven en `assertSafeTarget`.
 */

type Estado = (typeof ESTADOS)[number];
type Modalidad = 'remoto' | 'hibrido' | 'presencial';
type Resultado = 'pendiente' | 'paso' | 'no_paso';

export const DEMO_USER = {
  email: 'demo@postula.local',
  password: 'Demo1234!',
  nombre: 'Usuario Demo',
} as const;

export type SeedOptions = {
  email?: string;
  password?: string;
  nombre?: string;
};

export type SeedResult = {
  userId: string;
  email: string;
  postulaciones: number;
  contactos: number;
  entrevistas: number;
};

type EventSeed = {
  estado: Estado;
  daysAfter: number;
  nota?: string;
};

export type ApplicationSeed = {
  empresa: string;
  puesto: string;
  url: string;
  modalidad: Modalidad | null;
  ubicacion: string | null;
  salario_min: number | null;
  salario_max: number | null;
  moneda: string;
  fuente: string;
  notas: string;
  daysAgo: number;
  events: EventSeed[];
};

type ContactSeed = {
  applicationIndex: number;
  nombre: string;
  rol: string;
  email: string;
  linkedin: string;
  notas: string;
  daysAgo: number;
};

type InterviewSeed = {
  applicationIndex: number;
  etapa: string;
  daysFromNow: number;
  modalidad: 'presencial' | 'videollamada' | 'telefonica' | 'otra';
  entrevistador: string;
  notas: string;
  resultado: Resultado;
};

/**
 * Doce postulaciones repartidas en los últimos seis meses.
 *
 * La última entrada de `events` define el estado actual. La primera que sea
 * `aplicado` define `aplicado_en` y el tiempo hasta aplicar que calcula
 * `/stats`.
 */
const APPLICATIONS: ApplicationSeed[] = [
  {
    empresa: 'Nimbus Labs',
    puesto: 'Backend Developer',
    url: 'https://nimbus.example/jobs/backend',
    modalidad: 'remoto',
    ubicacion: 'CDMX',
    salario_min: 45_000,
    salario_max: 60_000,
    moneda: 'MXN',
    fuente: 'LinkedIn',
    notas: 'Guardada para revisar el stack.',
    daysAgo: 150,
    events: [{ estado: 'guardada', daysAfter: 0 }],
  },
  {
    empresa: 'Andes Cloud',
    puesto: 'Node.js Engineer',
    url: 'https://andes.example/jobs/node',
    modalidad: 'hibrido',
    ubicacion: 'Guadalajara',
    salario_min: 50_000,
    salario_max: 65_000,
    moneda: 'MXN',
    fuente: 'OCC',
    notas: 'CV enviado por el portal.',
    daysAgo: 140,
    events: [{ estado: 'aplicado', daysAfter: 2, nota: 'CV enviado.' }],
  },
  {
    empresa: 'Faro Studio',
    puesto: 'Full Stack Developer',
    url: 'https://faro.example/jobs/fullstack',
    modalidad: 'remoto',
    ubicacion: 'Monterrey',
    salario_min: 55_000,
    salario_max: 75_000,
    moneda: 'MXN',
    fuente: 'Referido',
    notas: 'Proceso con dos entrevistas.',
    daysAgo: 120,
    events: [
      { estado: 'aplicado', daysAfter: 3, nota: 'Postulación enviada.' },
      { estado: 'entrevista', daysAfter: 20, nota: 'Entrevista técnica agendada.' },
    ],
  },
  {
    empresa: 'Quantum Forge',
    puesto: 'Backend Engineer',
    url: 'https://quantum.example/jobs/backend',
    modalidad: 'presencial',
    ubicacion: 'Querétaro',
    salario_min: 48_000,
    salario_max: 58_000,
    moneda: 'MXN',
    fuente: 'Bolsa de trabajo',
    notas: 'Rechazo después de la prueba.',
    daysAgo: 105,
    events: [
      { estado: 'aplicado', daysAfter: 2 },
      { estado: 'rechazo', daysAfter: 30, nota: 'No continuaron el proceso.' },
    ],
  },
  {
    empresa: 'Lumen Data',
    puesto: 'Data Engineer',
    url: 'https://lumen.example/jobs/data',
    modalidad: 'remoto',
    ubicacion: 'Remoto',
    salario_min: 60_000,
    salario_max: 80_000,
    moneda: 'MXN',
    fuente: 'LinkedIn',
    notas: 'Esperando respuesta del reclutador.',
    daysAgo: 90,
    events: [{ estado: 'aplicado', daysAfter: 1 }],
  },
  {
    empresa: 'Cobalt Systems',
    puesto: 'API Developer',
    url: 'https://cobalt.example/jobs/api',
    modalidad: 'hibrido',
    ubicacion: 'CDMX',
    salario_min: 52_000,
    salario_max: 70_000,
    moneda: 'MXN',
    fuente: 'Referido',
    notas: 'Prueba técnica entregada.',
    daysAgo: 70,
    events: [
      { estado: 'aplicado', daysAfter: 2 },
      { estado: 'entrevista', daysAfter: 15 },
      { estado: 'prueba', daysAfter: 30, nota: 'Prueba técnica enviada.' },
    ],
  },
  {
    empresa: 'Atlas Mobile',
    puesto: 'Backend Developer',
    url: 'https://atlas.example/jobs/backend',
    modalidad: null,
    ubicacion: null,
    salario_min: null,
    salario_max: null,
    moneda: 'MXN',
    fuente: 'Portal',
    notas: 'Descartada por el rango salarial.',
    daysAgo: 55,
    events: [
      { estado: 'aplicado', daysAfter: 1 },
      { estado: 'descartada', daysAfter: 10, nota: 'El rango no coincidía.' },
    ],
  },
  {
    empresa: 'Verde Analytics',
    puesto: 'Backend Developer',
    url: 'https://verde.example/jobs/backend',
    modalidad: 'remoto',
    ubicacion: 'Remoto',
    salario_min: 50_000,
    salario_max: 68_000,
    moneda: 'MXN',
    fuente: 'LinkedIn',
    notas: 'Seguimiento pendiente.',
    daysAgo: 40,
    events: [{ estado: 'aplicado', daysAfter: 2 }],
  },
  {
    empresa: 'Solstice',
    puesto: 'Platform Engineer',
    url: 'https://solstice.example/jobs/platform',
    modalidad: 'hibrido',
    ubicacion: 'CDMX',
    salario_min: 65_000,
    salario_max: 85_000,
    moneda: 'MXN',
    fuente: 'Referido',
    notas: 'Segunda entrevista agendada.',
    daysAgo: 25,
    events: [
      { estado: 'aplicado', daysAfter: 3 },
      { estado: 'entrevista', daysAfter: 10, nota: 'Primera entrevista superada.' },
    ],
  },
  {
    empresa: 'Orbis Health',
    puesto: 'Backend Developer',
    url: 'https://orbis.example/jobs/backend',
    modalidad: 'remoto',
    ubicacion: 'Remoto',
    salario_min: 70_000,
    salario_max: 90_000,
    moneda: 'MXN',
    fuente: 'LinkedIn',
    notas: 'Oferta recibida; revisando condiciones.',
    daysAgo: 15,
    events: [
      { estado: 'aplicado', daysAfter: 2 },
      { estado: 'entrevista', daysAfter: 5 },
      { estado: 'oferta', daysAfter: 12, nota: 'Oferta formal por correo.' },
    ],
  },
  {
    empresa: 'Delta Logistics',
    puesto: 'Node Developer',
    url: 'https://delta.example/jobs/node',
    modalidad: 'presencial',
    ubicacion: 'Puebla',
    salario_min: 42_000,
    salario_max: 55_000,
    moneda: 'MXN',
    fuente: 'OCC',
    notas: 'Aplicación reciente.',
    daysAgo: 8,
    events: [{ estado: 'aplicado', daysAfter: 1 }],
  },
  {
    empresa: 'Kite Finance',
    puesto: 'Backend Developer',
    url: 'https://kite.example/jobs/backend',
    modalidad: null,
    ubicacion: 'Remoto',
    salario_min: null,
    salario_max: null,
    moneda: 'MXN',
    fuente: 'LinkedIn',
    notas: 'Guardada para aplicar esta semana.',
    daysAgo: 2,
    events: [{ estado: 'guardada', daysAfter: 0 }],
  },
];

const CONTACTS: ContactSeed[] = [
  {
    applicationIndex: 1,
    nombre: 'Ana López',
    rol: 'Reclutadora',
    email: 'ana.lopez@example.com',
    linkedin: 'https://www.linkedin.com/in/ana-lopez',
    notas: 'Contacto inicial del proceso.',
    daysAgo: 139,
  },
  {
    applicationIndex: 2,
    nombre: 'Bruno Méndez',
    rol: 'Engineering Manager',
    email: 'bruno.mendez@example.com',
    linkedin: 'https://www.linkedin.com/in/bruno-mendez',
    notas: 'Llevó la entrevista técnica.',
    daysAgo: 115,
  },
  {
    applicationIndex: 4,
    nombre: 'Carla Ruiz',
    rol: 'Talent Partner',
    email: 'carla.ruiz@example.com',
    linkedin: 'https://www.linkedin.com/in/carla-ruiz',
    notas: 'Pidió seguimiento por correo.',
    daysAgo: 88,
  },
  {
    applicationIndex: 5,
    nombre: 'Diego Sosa',
    rol: 'Tech Lead',
    email: 'diego.sosa@example.com',
    linkedin: 'https://www.linkedin.com/in/diego-sosa',
    notas: 'Revisó la prueba técnica.',
    daysAgo: 65,
  },
  {
    applicationIndex: 8,
    nombre: 'Elena Ortiz',
    rol: 'Reclutadora',
    email: 'elena.ortiz@example.com',
    linkedin: 'https://www.linkedin.com/in/elena-ortiz',
    notas: 'Coordina las entrevistas finales.',
    daysAgo: 20,
  },
];

const INTERVIEWS: InterviewSeed[] = [
  {
    applicationIndex: 2,
    etapa: 'Técnica',
    daysFromNow: 5,
    modalidad: 'videollamada',
    entrevistador: 'Bruno Méndez',
    notas: 'Repasar System Design y TypeScript.',
    resultado: 'pendiente',
  },
  {
    applicationIndex: 5,
    etapa: 'Prueba técnica',
    daysFromNow: -10,
    modalidad: 'presencial',
    entrevistador: 'Diego Sosa',
    notas: 'Prueba entregada y revisada.',
    resultado: 'paso',
  },
  {
    applicationIndex: 8,
    etapa: 'Screening',
    daysFromNow: 2,
    modalidad: 'telefonica',
    entrevistador: 'Elena Ortiz',
    notas: 'Llamada de 30 minutos.',
    resultado: 'pendiente',
  },
  {
    applicationIndex: 9,
    etapa: 'Final',
    daysFromNow: -12,
    modalidad: 'videollamada',
    entrevistador: 'Equipo de Orbis',
    notas: 'Entrevista con el equipo completo.',
    resultado: 'paso',
  },
  {
    applicationIndex: 3,
    etapa: 'Cultural',
    daysFromNow: -60,
    modalidad: 'videollamada',
    entrevistador: 'Recursos Humanos',
    notas: 'No hubo match con el equipo.',
    resultado: 'no_paso',
  },
];

/**
 * Bloquea el seed fuera de una base local.
 *
 * Se comprueban dos cosas independientes: el entorno y el host de la conexión.
 * Así un `.env` con `NODE_ENV=development` pero `DATABASE_URL` de Neon tampoco
 * puede recibir datos demo.
 */
function assertSafeTarget(): void {
  assertLocalDatabase('El seed');
}

/**
 * Inserta una postulación del seed junto con todo su historial de eventos,
 * dentro de la transacción que ya abrió quien llama (`seedDemo` o el
 * generador de la cuenta demo de entrevista, que reutiliza esta función).
 *
 * Las fechas se derivan de `daysAgo`/`daysAfter` con enteros que PostgreSQL
 * resta de `now()`: así el seed genera datos históricos (días hasta aplicar,
 * serie mensual) coherentes sin depender de la fecha en que se ejecuta.
 * Devuelve el id de la postulación creada.
 */
export async function insertApplication(
  client: PoolClient,
  userId: string,
  seed: ApplicationSeed,
  // Vínculo opcional con una vacante importada (post-v1): el seed normal
  // crea postulaciones a mano (null); la cuenta demo de entrevista marca
  // una como convertida desde su borrador.
  jobPostingId: string | null = null,
): Promise<string> {
  const lastEvent = seed.events.at(-1);
  const firstApplied = seed.events.find((event) => event.estado === 'aplicado');

  if (!lastEvent) {
    throw new Error(`La postulación de ${seed.empresa} no tiene eventos`);
  }

  // Días transcurridos desde la creación hasta la aplicación y la última
  // edición. Se pasan como enteros para que PostgreSQL haga la aritmética.
  const appliedDaysAgo = firstApplied
    ? seed.daysAgo - firstApplied.daysAfter
    : null;
  const updatedDaysAgo = seed.daysAgo - lastEvent.daysAfter;

  const result = await client.query<{ id: string }>(
    `INSERT INTO applications (
       user_id, empresa, puesto, url, modalidad, ubicacion,
       salario_min, salario_max, moneda, estado, fuente, notas,
       aplicado_en, job_posting_id, created_at, updated_at
     )
     VALUES (
       $1, $2, $3, $4, $5, $6,
       $7, $8, $9, $10, $11, $12,
       CASE WHEN $13::int IS NULL THEN NULL ELSE CURRENT_DATE - $13::int END,
       $16,
       now() - make_interval(days => $14::int),
       now() - make_interval(days => $15::int)
     )
     RETURNING id`,
    [
      userId,
      seed.empresa,
      seed.puesto,
      seed.url,
      seed.modalidad,
      seed.ubicacion,
      seed.salario_min,
      seed.salario_max,
      seed.moneda,
      lastEvent.estado,
      seed.fuente,
      seed.notas,
      appliedDaysAgo,
      seed.daysAgo,
      updatedDaysAgo,
      jobPostingId,
    ],
  );

  const applicationId = result.rows[0]!.id;
  let previous: Estado | null = null;

  for (const event of seed.events) {
    await client.query(
      `INSERT INTO application_events (
         application_id, estado_anterior, estado_nuevo, nota, created_at
       )
       VALUES ($1, $2, $3, $4, now() - make_interval(days => $5::int))`,
      [
        applicationId,
        previous,
        event.estado,
        event.nota ?? null,
        seed.daysAgo - event.daysAfter,
      ],
    );

    previous = event.estado;
  }

  return applicationId;
}

/**
 * Carga los datos demo de forma idempotente.
 *
 * Crea (o reutiliza conservando su id) la cuenta demo y reemplaza solo sus
 * postulaciones y datos dependientes, todo dentro de una transacción
 * serializada con advisory lock: dos ejecuciones simultáneas no duplican
 * datos. Las guardas de `assertSafeTarget` impiden correrlo fuera de local.
 */
export async function seedDemo(
  options: SeedOptions = {},
): Promise<SeedResult> {
  assertSafeTarget();

  const email = options.email ?? DEMO_USER.email;
  const password = options.password ?? DEMO_USER.password;
  const nombre = options.nombre ?? DEMO_USER.nombre;

  // El hash es costoso (bcrypt 12); se calcula antes de abrir la transacción
  // para no retener una conexión mientras consume CPU.
  const passwordHash = await hashPassword(password);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    // Serializa dos seeds simultáneos; el segundo espera y no duplica datos.
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('postula_seed_demo'))",
    );

    const existing = await client.query<{ id: string }>(
      'SELECT id FROM users WHERE lower(email) = lower($1)',
      [email],
    );

    let userId: string;

    if (existing.rows[0]) {
      userId = existing.rows[0].id;

      // Conserva el usuario y su id para no invalidar tokens demo. Las
      // postulaciones borradas arrastran eventos, contactos y entrevistas.
      await client.query('DELETE FROM applications WHERE user_id = $1', [
        userId,
      ]);
      await client.query(
        'UPDATE users SET password_hash = $2, nombre = $3 WHERE id = $1',
        [userId, passwordHash, nombre],
      );
    } else {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO users (email, password_hash, nombre)
         VALUES ($1, $2, $3)
         RETURNING id`,
        [email, passwordHash, nombre],
      );

      userId = inserted.rows[0]!.id;
    }

    const applicationIds: string[] = [];

    for (const application of APPLICATIONS) {
      applicationIds.push(
        await insertApplication(client, userId, application),
      );
    }

    for (const contact of CONTACTS) {
      await client.query(
        `INSERT INTO contacts (
           application_id, nombre, rol, email, linkedin, notas,
           created_at, updated_at
         )
         VALUES (
           $1, $2, $3, $4, $5, $6,
           now() - make_interval(days => $7::int),
           now() - make_interval(days => $7::int)
         )`,
        [
          applicationIds[contact.applicationIndex]!,
          contact.nombre,
          contact.rol,
          contact.email,
          contact.linkedin,
          contact.notas,
          contact.daysAgo,
        ],
      );
    }

    for (const interview of INTERVIEWS) {
      await client.query(
        `INSERT INTO interviews (
           application_id, etapa, fecha, modalidad, entrevistador, notas,
           resultado, created_at, updated_at
         )
         VALUES (
           $1, $2, now() + make_interval(days => $3::int), $4, $5, $6, $7,
           now() - interval '3 days',
           now() - interval '3 days'
         )`,
        [
          applicationIds[interview.applicationIndex]!,
          interview.etapa,
          interview.daysFromNow,
          interview.modalidad,
          interview.entrevistador,
          interview.notas,
          interview.resultado,
        ],
      );
    }

    await client.query('COMMIT');

    return {
      userId,
      email,
      postulaciones: APPLICATIONS.length,
      contactos: CONTACTS.length,
      entrevistas: INTERVIEWS.length,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
