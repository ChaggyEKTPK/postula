import { afterAll, describe, expect, it } from 'vitest';
import {
  createDemoInterviewAccount,
  deleteDemoInterviewAccount,
} from '../../src/db/demo-interview.js';
import { pool } from '../../src/db/pool.js';

/**
 * Tests del generador de la cuenta demo de entrevistas, en local.
 *
 * El CLI real exige producción (`productionOnly`), pero el núcleo se prueba
 * aquí contra la base local de tests con correos `test-demo-interview-*`
 * del dominio demo; el `afterAll` borra esas cuentas y sus datos en cascada.
 */

const sufijo = Date.now();
const email = `test-demo-interview-${sufijo}@demo.postula.local`;
const password = 'DemoE2E123!';

async function conteos(correo: string) {
  const result = await pool.query<{
    apps: number;
    contacts: number;
    interviews: number;
    jobPostings: number;
    documents: number;
    checklistItems: number;
  }>(
    `SELECT
       (SELECT COUNT(*)::int FROM applications a
          JOIN users u ON u.id = a.user_id WHERE lower(u.email) = lower($1)) AS apps,
       (SELECT COUNT(*)::int FROM contacts c
          JOIN applications a ON a.id = c.application_id
          JOIN users u ON u.id = a.user_id WHERE lower(u.email) = lower($1)) AS contacts,
       (SELECT COUNT(*)::int FROM interviews i
          JOIN applications a ON a.id = i.application_id
          JOIN users u ON u.id = a.user_id WHERE lower(u.email) = lower($1)) AS interviews,
       (SELECT COUNT(*)::int FROM job_postings j
          JOIN users u ON u.id = j.user_id WHERE lower(u.email) = lower($1)) AS "jobPostings",
       (SELECT COUNT(*)::int FROM application_documents d
          JOIN applications a ON a.id = d.application_id
          JOIN users u ON u.id = a.user_id WHERE lower(u.email) = lower($1)) AS documents,
       (SELECT COUNT(*)::int FROM application_checklist_items c
          JOIN applications a ON a.id = c.application_id
          JOIN users u ON u.id = a.user_id WHERE lower(u.email) = lower($1)) AS "checklistItems"`,
    [correo],
  );

  return result.rows[0]!;
}

async function existe(correo: string): Promise<boolean> {
  const result = await pool.query(
    'SELECT 1 FROM users WHERE lower(email) = lower($1)',
    [correo],
  );

  return (result.rowCount ?? 0) > 0;
}

afterAll(async () => {
  await pool.query('DELETE FROM users WHERE email LIKE $1', [
    'test-demo-interview-%@demo.postula.local',
  ]);
  await pool.end();
});

describe('createDemoInterviewAccount', () => {
  it('en dry-run no crea la cuenta', async () => {
    const result = await createDemoInterviewAccount({ email, dryRun: true });

    expect(result.dryRun).toBe(true);
    expect(result.existed).toBe(false);
    expect(result.userId).toBeNull();
    expect(await existe(email)).toBe(false);
  });

  it('crea la cuenta con el dataset mínimo (3/1/1 + vacantes, documentos y checklist)', async () => {
    const result = await createDemoInterviewAccount({ email, password });

    expect(result.existed).toBe(false);
    expect(result.userId).toEqual(expect.any(String));
    expect(result.generatedPassword).toBeNull();
    expect(result.applications).toBe(3);
    expect(result.jobPostings).toBe(2);
    expect(result.documents).toBe(2);
    expect(result.checklistItems).toBe(3);
    expect(await conteos(email)).toEqual({
      apps: 3,
      contacts: 1,
      interviews: 1,
      jobPostings: 2,
      documents: 2,
      checklistItems: 3,
    });

    // Una vacante queda como borrador y la otra convertida, enlazada a Globex.
    // Acotado a esta cuenta: otros archivos de test insertan vacantes en
    // paralelo y un conteo global bailaría según el orden de ejecución.
    const vinculacion = await pool.query<{
      convertidas: number;
      borradores: number;
      enlazadas: number;
    }>(
      `SELECT
         (SELECT COUNT(*)::int FROM job_postings j
            JOIN users u ON u.id = j.user_id
            WHERE lower(u.email) = lower($1) AND j.converted_at IS NOT NULL) AS convertidas,
         (SELECT COUNT(*)::int FROM job_postings j
            JOIN users u ON u.id = j.user_id
            WHERE lower(u.email) = lower($1) AND j.converted_at IS NULL) AS borradores,
         (SELECT COUNT(*)::int FROM applications a
            JOIN users u ON u.id = a.user_id
            WHERE lower(u.email) = lower($1) AND a.job_posting_id IS NOT NULL) AS enlazadas`,
      [email],
    );
    const vinculos = vinculacion.rows[0]!;

    expect(vinculos.convertidas).toBe(1);
    expect(vinculos.borradores).toBe(1);
    expect(vinculos.enlazadas).toBe(1);
  });

  it('al recrear reemplaza la cuenta y rota el id', async () => {
    const primera = await pool.query<{ id: string }>(
      'SELECT id FROM users WHERE lower(email) = lower($1)',
      [email],
    );

    const result = await createDemoInterviewAccount({ email, password });

    expect(result.existed).toBe(true);
    expect(result.userId).not.toBe(primera.rows[0]!.id);
    expect(await conteos(email)).toEqual({
      apps: 3,
      contacts: 1,
      interviews: 1,
      jobPostings: 2,
      documents: 2,
      checklistItems: 3,
    });
  });

  it('rechaza correos fuera del dominio demo', async () => {
    await expect(
      createDemoInterviewAccount({ email: 'nadie@example.com', password }),
    ).rejects.toThrow('@demo.postula.local');
  });
});

describe('deleteDemoInterviewAccount', () => {
  it('en dry-run no borra la cuenta', async () => {
    const result = await deleteDemoInterviewAccount({ email, dryRun: true });

    expect(result.dryRun).toBe(true);
    expect(result.deleted).toBe(false);
    expect(result.existed).toBe(true);
    expect(await existe(email)).toBe(true);
  });

  it('borra la cuenta y sus datos en cascada', async () => {
    const result = await deleteDemoInterviewAccount({ email });

    expect(result.deleted).toBe(true);
    expect(await existe(email)).toBe(false);
    expect(await conteos(email)).toEqual({
      apps: 0,
      contacts: 0,
      interviews: 0,
      jobPostings: 0,
      documents: 0,
      checklistItems: 0,
    });
  });
});
