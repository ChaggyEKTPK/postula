import { env } from '../../config/env.js';
import { pool } from '../../db/pool.js';
import { ESTADOS, MODALIDADES } from '../applications/schemas.js';

/**
 * Estadísticas del usuario y agregados públicos.
 *
 * Se prioriza una respuesta simple y barata: conteos con `FILTER`, una serie
 * de 6 meses y el tiempo medio hasta aplicar. No se calculan promedios de
 * salario porque mezclarían monedas distintas.
 */

type EstadoCounts = Record<(typeof ESTADOS)[number], number>;
type ModalidadCounts = Record<(typeof MODALIDADES)[number], number>;

type ApplicationsRow = EstadoCounts &
  ModalidadCounts & {
    total: number;
    sin_especificar: number;
  };

type ConversionRow = {
  aplicadas: number;
  con_respuesta: number;
  con_entrevista: number;
  con_oferta: number;
};

type InterviewsRow = {
  total: number;
  proximas: number;
  pasadas: number;
  pendiente: number;
  paso: number;
  no_paso: number;
};

type MonthRow = {
  mes: string;
  postulaciones: number;
  aplicadas: number;
};

export type Stats = {
  resumen: {
    total: number;
    por_estado: EstadoCounts;
    por_modalidad: ModalidadCounts & { sin_especificar: number };
  };
  conversion: {
    aplicadas: number;
    con_respuesta: number;
    con_entrevista: number;
    con_oferta: number;
    tasa_respuesta: number;
    tasa_entrevista: number;
    tasa_oferta: number;
  };
  entrevistas: {
    total: number;
    proximas: number;
    pasadas: number;
    por_resultado: { pendiente: number; paso: number; no_paso: number };
  };
  contactos: { total: number };
  por_mes: MonthRow[];
  tiempos: { dias_hasta_aplicar: number };
};

export type PublicStats = {
  postulaciones: number;
  entrevistas: number;
  ofertas: number;
  empresas: number;
  actualizado_en: string;
};

/**
 * Cociente `parte/base` redondeado a 3 decimales, para las tasas de
 * conversión de `getStats`.
 *
 * Si `base` es 0 devuelve 0 en vez de NaN: un usuario nuevo sin
 * postulaciones debe ver una tasa en 0, no un valor imposible.
 */
function tasa(parte: number, base: number): number {
  return base === 0 ? 0 : Math.round((parte / base) * 1000) / 1000;
}

/**
 * Estadísticas privadas del usuario autenticado: conteos por estado, tasas
 * de conversión, serie mensual, totales de contactos/entrevistas y el
 * promedio de días entre guardar una postulación y aplicar a ella.
 *
 * Todo se filtra por `userId`: ningún agregado incluye datos de otros
 * usuarios.
 */
export async function getStats(userId: string): Promise<Stats> {
  const [
    applications,
    conversion,
    interviews,
    contacts,
    months,
    timeToApply,
  ] = await Promise.all([
    pool.query<ApplicationsRow>(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE estado = 'guardada')::int AS guardada,
         COUNT(*) FILTER (WHERE estado = 'aplicado')::int AS aplicado,
         COUNT(*) FILTER (WHERE estado = 'entrevista')::int AS entrevista,
         COUNT(*) FILTER (WHERE estado = 'prueba')::int AS prueba,
         COUNT(*) FILTER (WHERE estado = 'oferta')::int AS oferta,
         COUNT(*) FILTER (WHERE estado = 'rechazo')::int AS rechazo,
         COUNT(*) FILTER (WHERE estado = 'descartada')::int AS descartada,
         COUNT(*) FILTER (WHERE modalidad = 'remoto')::int AS remoto,
         COUNT(*) FILTER (WHERE modalidad = 'hibrido')::int AS hibrido,
         COUNT(*) FILTER (WHERE modalidad = 'presencial')::int AS presencial,
         COUNT(*) FILTER (WHERE modalidad IS NULL)::int AS sin_especificar
       FROM applications
       WHERE user_id = $1`,
      [userId],
    ),
    pool.query<ConversionRow>(
      `SELECT
         COUNT(*) FILTER (WHERE a.aplicado_en IS NOT NULL)::int AS aplicadas,
         COUNT(*) FILTER (
           WHERE a.aplicado_en IS NOT NULL AND EXISTS (
             SELECT 1 FROM application_events e
             WHERE e.application_id = a.id
               AND e.estado_nuevo IN ('entrevista', 'prueba', 'oferta', 'rechazo')
           )
         )::int AS con_respuesta,
         COUNT(*) FILTER (
           WHERE a.aplicado_en IS NOT NULL AND EXISTS (
             SELECT 1 FROM application_events e
             WHERE e.application_id = a.id AND e.estado_nuevo = 'entrevista'
           )
         )::int AS con_entrevista,
         COUNT(*) FILTER (
           WHERE a.aplicado_en IS NOT NULL AND EXISTS (
             SELECT 1 FROM application_events e
             WHERE e.application_id = a.id AND e.estado_nuevo = 'oferta'
           )
         )::int AS con_oferta
       FROM applications a
       WHERE a.user_id = $1`,
      [userId],
    ),
    pool.query<InterviewsRow>(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE i.fecha >= now())::int AS proximas,
         COUNT(*) FILTER (WHERE i.fecha < now())::int AS pasadas,
         COUNT(*) FILTER (WHERE i.resultado = 'pendiente')::int AS pendiente,
         COUNT(*) FILTER (WHERE i.resultado = 'paso')::int AS paso,
         COUNT(*) FILTER (WHERE i.resultado = 'no_paso')::int AS no_paso
       FROM interviews i
       JOIN applications a ON a.id = i.application_id
       WHERE a.user_id = $1`,
      [userId],
    ),
    pool.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM contacts c
       JOIN applications a ON a.id = c.application_id
       WHERE a.user_id = $1`,
      [userId],
    ),
    pool.query<MonthRow>(
      `SELECT
         to_char(mes, 'YYYY-MM') AS mes,
         COUNT(a.id)::int AS postulaciones,
         COUNT(a.id) FILTER (WHERE a.aplicado_en IS NOT NULL)::int AS aplicadas
       FROM generate_series(
         date_trunc('month', now() AT TIME ZONE 'UTC') - interval '5 months',
         date_trunc('month', now() AT TIME ZONE 'UTC'),
         interval '1 month'
       ) AS mes
       LEFT JOIN applications a
         ON a.user_id = $1
        AND date_trunc('month', a.created_at AT TIME ZONE 'UTC') = mes
       GROUP BY mes
       ORDER BY mes`,
      [userId],
    ),
    pool.query<{ dias: number }>(
      `SELECT
         COALESCE(
           ROUND(
             AVG(EXTRACT(EPOCH FROM (e.first_aplicado - a.created_at)) / 86400)::numeric,
             1
           ),
           0
         )::float AS dias
       FROM applications a
       JOIN LATERAL (
         SELECT MIN(created_at) AS first_aplicado
         FROM application_events
         WHERE application_id = a.id AND estado_nuevo = 'aplicado'
       ) e ON TRUE
       WHERE a.user_id = $1`,
      [userId],
    ),
  ]);

  const app = applications.rows[0]!;
  const conv = conversion.rows[0]!;
  const int = interviews.rows[0]!;

  const porEstado = Object.fromEntries(
    ESTADOS.map((estado) => [estado, app[estado]]),
  ) as EstadoCounts;

  const porModalidad = Object.fromEntries(
    MODALIDADES.map((modalidad) => [modalidad, app[modalidad]]),
  ) as ModalidadCounts;

  return {
    resumen: {
      total: app.total,
      por_estado: porEstado,
      por_modalidad: {
        ...porModalidad,
        sin_especificar: app.sin_especificar,
      },
    },
    conversion: {
      aplicadas: conv.aplicadas,
      con_respuesta: conv.con_respuesta,
      con_entrevista: conv.con_entrevista,
      con_oferta: conv.con_oferta,
      tasa_respuesta: tasa(conv.con_respuesta, conv.aplicadas),
      tasa_entrevista: tasa(conv.con_entrevista, conv.aplicadas),
      tasa_oferta: tasa(conv.con_oferta, conv.aplicadas),
    },
    entrevistas: {
      total: int.total,
      proximas: int.proximas,
      pasadas: int.pasadas,
      por_resultado: {
        pendiente: int.pendiente,
        paso: int.paso,
        no_paso: int.no_paso,
      },
    },
    contactos: { total: contacts.rows[0]!.total },
    por_mes: months.rows,
    tiempos: { dias_hasta_aplicar: timeToApply.rows[0]!.dias },
  };
}

/**
 * Agregados públicos sin datos personales, para el sitio público.
 *
 * Solo devuelve conteos (postulaciones, entrevistas, ofertas y empresas
 * distintas) y la marca de tiempo de la consulta; nunca nombres, correos
 * ni textos de usuario.
 *
 * Si el servidor tiene `COUNTER_USER_EMAIL`, los agregados cuentan solo las
 * postulaciones de esa cuenta, igual que `getPublicCounter`: así las cifras
 * públicas del portafolio no suman cuentas demo ni registros ajenos. Sin la
 * variable fijada, son los totales globales históricos.
 */
export async function getPublicStats(
  // Por defecto se usa la cuenta fijada en el servidor (COUNTER_USER_EMAIL);
  // el parámetro existe para poder probar el filtro sin recargar el proceso.
  userEmail: string | null = env.COUNTER_USER_EMAIL ?? null,
): Promise<PublicStats> {
  // Una sola consulta para ambos modos: con `$1` nulo el filtro siempre
  // cumple (total global); con correo, el CTE `target` resuelve la cuenta y
  // cada subconsulta se acota a ella. Si el correo no tiene cuenta, el CTE
  // viene vacío y todos los conteos dan 0.
  const result = await pool.query<Omit<PublicStats, 'actualizado_en'>>(
    `WITH target AS (
       SELECT id FROM users WHERE lower(email) = $1
     )
     SELECT
       (
         SELECT COUNT(*)::int FROM applications a
         WHERE $1::text IS NULL
            OR a.user_id IN (SELECT id FROM target)
       ) AS postulaciones,
       (
         SELECT COUNT(*)::int
         FROM interviews i
         JOIN applications a ON a.id = i.application_id
         WHERE $1::text IS NULL
            OR a.user_id IN (SELECT id FROM target)
       ) AS entrevistas,
       (
         SELECT COUNT(*)::int FROM applications a
         WHERE estado = 'oferta'
           AND ($1::text IS NULL OR a.user_id IN (SELECT id FROM target))
       ) AS ofertas,
       (
         SELECT COUNT(DISTINCT empresa)::int FROM applications a
         WHERE $1::text IS NULL
            OR a.user_id IN (SELECT id FROM target)
       ) AS empresas`,
    [userEmail?.toLowerCase() ?? null],
  );

  return { ...result.rows[0]!, actualizado_en: new Date().toISOString() };
}

/**
 * Total para el contador público de la home (marcador tipo «puntuación»).
 *
 * Si el servidor tiene `COUNTER_USER_EMAIL`, cuenta solo las postulaciones
 * de esa cuenta; si no, suma todas. Solo se devuelve el número: nunca el
 * correo ni ningún dato personal.
 */
export async function getPublicCounter(
  // Por defecto se usa la cuenta fijada en el servidor (COUNTER_USER_EMAIL);
  // el parámetro existe para poder probar el filtro sin recargar el proceso.
  userEmail: string | null = env.COUNTER_USER_EMAIL ?? null,
): Promise<{ postulaciones: number }> {
  // Una sola consulta para ambos casos: con `$1` nulo el WHERE siempre
  // cumple (total global); con correo, solo cuenta las suyas. El LEFT JOIN
  // mantiene 0 si el correo no tiene cuenta o no tiene postulaciones.
  const result = await pool.query<{ postulaciones: number }>(
    `SELECT COUNT(*)::int AS postulaciones
       FROM applications AS a
       LEFT JOIN users AS u ON u.id = a.user_id
      WHERE $1::text IS NULL OR lower(u.email) = $1`,
    [userEmail],
  );

  return { postulaciones: result.rows[0]!.postulaciones };
}
