import { pool } from '../db/pool.js';

/**
 * Cuentas demo: dominio reservado y topes de uso.
 *
 * Las cuentas demo (la de entrevistas generada con `db:demo-interview` y
 * las efímeras que crea la web) usan `@demo.postula.local`. Ese dominio
 * identifica cuentas compartidas o desechables, así que la API les aplica
 * límites más estrictos que a una cuenta normal para que nadie las use
 * para llenar la base: menos escrituras por ventana y topes de filas.
 *
 * La limpieza diaria de GitHub Actions borra estas cuentas al superar la
 * retención, así que el abuso posible siempre es temporal.
 */

/** Dominio reservado a las cuentas demo (efímeras o de entrevista). */
export const DEMO_EMAIL_DOMAIN = '@demo.postula.local';

/** Máximo de postulaciones que puede tener una cuenta demo. */
export const DEMO_MAX_APPLICATIONS = 20;

/** Máximo de contactos por postulación en una cuenta demo. */
export const DEMO_MAX_CONTACTS_PER_APPLICATION = 10;

/** Máximo de entrevistas por postulación en una cuenta demo. */
export const DEMO_MAX_INTERVIEWS_PER_APPLICATION = 10;

/** Máximo de vacantes importadas que puede guardar una cuenta demo. */
export const DEMO_MAX_JOB_POSTINGS = 20;

/** Máximo de documentos por postulación en una cuenta demo. */
export const DEMO_MAX_DOCUMENTS_PER_APPLICATION = 5;

/** Máximo de pasos de checklist por postulación en una cuenta demo. */
export const DEMO_MAX_CHECKLIST_ITEMS_PER_APPLICATION = 20;

/** Escrituras permitidas a una cuenta demo cada 15 minutos (la normal: 200). */
export const DEMO_WRITE_LIMIT = 50;

/** `true` si el correo pertenece al dominio reservado de cuentas demo. */
export function isDemoEmail(email: string | undefined): boolean {
  return typeof email === 'string' && email.toLowerCase().endsWith(DEMO_EMAIL_DOMAIN);
}

/**
 * `true` si la cuenta del id usa el dominio demo.
 *
 * Los servicios reciben solo el `userId`, así que esta consulta resuelve
 * si aplican los topes demo antes de crear filas. Es un `SELECT` por PK y
 * solo se ejecuta en operaciones de creación.
 */
export async function isDemoUser(userId: string): Promise<boolean> {
  const result = await pool.query<{ email: string }>(
    'SELECT email FROM users WHERE id = $1',
    [userId],
  );

  return isDemoEmail(result.rows[0]?.email);
}
