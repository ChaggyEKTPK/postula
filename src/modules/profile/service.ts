import { pool } from '../../db/pool.js';
import type { PutProfileInput } from './schemas.js';

/**
 * Perfil profesional del usuario autenticado.
 *
 * Es un recurso 1:1 con la cuenta: existe como mucho una fila por usuario
 * y el `PUT` la crea o la reemplaza (upsert). Si todavía no hay perfil, la
 * lectura devuelve `null` en vez de 404: para el cliente es un estado
 * normal («aún no lo completas»), no un error.
 */

const COLUMNS = `user_id, titulo, resumen, experiencia, habilidades,
  formacion, ubicacion, telefono, enlace_portafolio, created_at, updated_at`;

export type Profile = {
  user_id: string;
  titulo: string | null;
  resumen: string | null;
  experiencia: string | null;
  habilidades: string | null;
  formacion: string | null;
  ubicacion: string | null;
  telefono: string | null;
  enlace_portafolio: string | null;
  created_at: Date;
  updated_at: Date;
};

/** Devuelve el perfil del usuario, o `null` si aún no lo ha creado. */
export async function getProfile(userId: string): Promise<Profile | null> {
  const result = await pool.query<Profile>(
    `SELECT ${COLUMNS} FROM profiles WHERE user_id = $1`,
    [userId],
  );

  return result.rows[0] ?? null;
}

/** Campos editables del perfil: lista fija, única fuente para el SQL. */
const PROFILE_FIELDS = [
  'titulo',
  'resumen',
  'experiencia',
  'habilidades',
  'formacion',
  'ubicacion',
  'telefono',
  'enlace_portafolio',
] as const;

/**
 * Crea el perfil o actualiza los campos enviados (contrato PUT parcial).
 *
 * Omitir un campo (undefined tras Zod; "" también llega así vía
 * `emptyToUndefined`) CONSERVA el valor guardado: un cliente que manda
 * solo lo que cambió no pierde el resto del perfil. Enviar `null`
 * explícito SÍ borra el campo. El `ON CONFLICT` sobre la clave primaria
 * hace el upsert en una sola consulta, y el `SET` solo incluye las
 * columnas efectivamente enviadas.
 */
export async function upsertProfile(
  userId: string,
  input: PutProfileInput,
): Promise<Profile> {
  // Campos presentes en la petición (null explícito cuenta como presente).
  const provided = PROFILE_FIELDS.filter((field) => input[field] !== undefined);

  // Nada que aplicar y ya hay perfil: se devuelve tal cual, sin tocarlo.
  if (provided.length === 0) {
    const existing = await getProfile(userId);

    if (existing) {
      return existing;
    }
    // Sin perfil previo se cae al INSERT con todo null: fila vacía
    // equivalente a lo que el contrato anterior producía.
  }

  // Solo las columnas enviadas entran al SET; con la lista fija de arriba
  // no hay riesgo de inyección (los nombres nunca vienen del cliente).
  const fieldsToSet = provided.length > 0 ? provided : PROFILE_FIELDS;
  const setClause = fieldsToSet
    .map((field) => `${field} = EXCLUDED.${field}`)
    .join(', ');

  const result = await pool.query<Profile>(
    `INSERT INTO profiles (
       user_id, titulo, resumen, experiencia, habilidades, formacion,
       ubicacion, telefono, enlace_portafolio
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (user_id) DO UPDATE SET ${setClause}
     RETURNING ${COLUMNS}`,
    [
      userId,
      input.titulo ?? null,
      input.resumen ?? null,
      input.experiencia ?? null,
      input.habilidades ?? null,
      input.formacion ?? null,
      input.ubicacion ?? null,
      input.telefono ?? null,
      input.enlace_portafolio ?? null,
    ],
  );

  return result.rows[0]!;
}
