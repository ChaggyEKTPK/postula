import { afterAll, describe, expect, it } from 'vitest';
import { pool } from '../../src/db/pool.js';
import { seedDemo } from '../../src/db/seed.js';
import { verifyPassword } from '../../src/lib/password.js';

/**
 * Tests del seed demo.
 *
 * Usan un correo con prefijo `test-seed-` para limpiarlo sin tocar el usuario
 * demo real ni los datos de otros tests. La segunda ejecución comprueba la
 * idempotencia y que se conserva el id del usuario.
 */

const email = `test-seed-${Date.now()}@example.com`;
const password = 'Password123!';
let userId = '';

afterAll(async () => {
  await pool.query('DELETE FROM users WHERE email LIKE $1', ['test-seed-%']);
  await pool.end();
});

type Counts = {
  postulaciones: number;
  contactos: number;
  entrevistas: number;
  eventos: number;
};

async function countsFor(id: string): Promise<Counts> {
  const result = await pool.query<Counts>(
    `SELECT
       (SELECT count(*)::int FROM applications WHERE user_id = $1) AS postulaciones,
       (SELECT count(*)::int FROM contacts c
          JOIN applications a ON a.id = c.application_id
         WHERE a.user_id = $1) AS contactos,
       (SELECT count(*)::int FROM interviews i
          JOIN applications a ON a.id = i.application_id
         WHERE a.user_id = $1) AS entrevistas,
       (SELECT count(*)::int FROM application_events e
          JOIN applications a ON a.id = e.application_id
         WHERE a.user_id = $1) AS eventos`,
    [id],
  );

  return result.rows[0]!;
}

describe('seedDemo', () => {
  it('crea un usuario demo con datos coherentes', async () => {
    const result = await seedDemo({ email, password, nombre: 'Seed Test' });
    userId = result.userId;

    expect(result.email).toBe(email);
    expect(result.postulaciones).toBe(12);
    expect(result.contactos).toBe(5);
    expect(result.entrevistas).toBe(5);

    const counts = await countsFor(userId);
    expect(counts).toEqual({
      postulaciones: 12,
      contactos: 5,
      entrevistas: 5,
      eventos: 20,
    });

    const user = await pool.query<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE id = $1',
      [userId],
    );
    expect(await verifyPassword(password, user.rows[0]!.password_hash)).toBe(
      true,
    );
  });

  it('genera estados y conversiones utilizables por /stats', async () => {
    const states = await pool.query<{ estado: string; total: number }>(
      `SELECT estado, count(*)::int AS total
       FROM applications
       WHERE user_id = $1
       GROUP BY estado`,
      [userId],
    );

    expect(
      Object.fromEntries(states.rows.map((row) => [row.estado, row.total])),
    ).toEqual({
      guardada: 2,
      aplicado: 4,
      entrevista: 2,
      prueba: 1,
      oferta: 1,
      rechazo: 1,
      descartada: 1,
    });

    const guardadas = await pool.query<{ total: number }>(
      `SELECT count(*)::int AS total
       FROM applications
       WHERE user_id = $1 AND estado = 'guardada' AND aplicado_en IS NULL`,
      [userId],
    );
    expect(guardadas.rows[0]!.total).toBe(2);

    const ofertas = await pool.query<{ total: number }>(
      `SELECT count(*)::int AS total
       FROM application_events e
       JOIN applications a ON a.id = e.application_id
       WHERE a.user_id = $1 AND e.estado_nuevo = 'oferta'`,
      [userId],
    );
    expect(ofertas.rows[0]!.total).toBe(1);

    const interviews = await pool.query<{ resultado: string; total: number }>(
      `SELECT i.resultado, count(*)::int AS total
       FROM interviews i
       JOIN applications a ON a.id = i.application_id
       WHERE a.user_id = $1
       GROUP BY i.resultado`,
      [userId],
    );
    expect(
      Object.fromEntries(
        interviews.rows.map((row) => [row.resultado, row.total]),
      ),
    ).toEqual({ pendiente: 2, paso: 2, no_paso: 1 });
  });

  it('es idempotente y conserva el id del usuario', async () => {
    const before = await countsFor(userId);
    const result = await seedDemo({ email, password, nombre: 'Seed Test' });

    expect(result.userId).toBe(userId);
    expect(await countsFor(userId)).toEqual(before);

    const users = await pool.query<{ total: number }>(
      'SELECT count(*)::int AS total FROM users WHERE lower(email) = lower($1)',
      [email],
    );
    expect(users.rows[0]!.total).toBe(1);
  });
});
