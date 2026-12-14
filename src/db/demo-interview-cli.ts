import {
  createDemoInterviewAccount,
  deleteDemoInterviewAccount,
} from './demo-interview.js';
import { pool } from './pool.js';

/**
 * CLI de la cuenta demo de entrevistas. Solo producción, solo el dueño.
 *
 * Uso (desde tu terminal, nunca desde Render):
 *   NODE_ENV=production ALLOW_DEMO_ACCOUNT_SEED=1 \
 *   DATABASE_URL='<tu cadena pooled de Neon>' \
 *     npm run db:demo-interview              # crea o recrea la cuenta
 *   ... npm run db:demo-interview:delete     # borra la cuenta al terminar
 *   ... -- --dry-run                         # simula sin escribir
 *
 * La contraseña generada se muestra una sola vez, por stdout: guárdala en
 * tu gestor y entrégala al entrevistador por un canal que no quede en el
 * repo. Al recrear la cuenta, la contraseña y los tokens anteriores dejan
 * de servir.
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const deleting = args.includes('--delete') || args.includes('delete');
  const dryRun = args.includes('--dry-run');

  if (deleting) {
    const result = await deleteDemoInterviewAccount({
      dryRun,
      productionOnly: true,
    });

    if (result.dryRun) {
      console.log(
        `Dry-run: la cuenta ${result.email} se borraría si existe (el borrado real no se ejecutó).`,
      );
    } else if (result.deleted) {
      console.log(`Cuenta demo eliminada: ${result.email} (con todos sus datos en cascada).`);
    } else {
      console.log(`No existía ninguna cuenta demo con el correo ${result.email}.`);
    }

    return;
  }

  const result = await createDemoInterviewAccount({
    dryRun,
    productionOnly: true,
  });

  if (result.dryRun) {
    console.log(
      `Dry-run: se ${result.existed ? 'recrearía' : 'crearía'} la cuenta ${result.email} ` +
        `con ${result.applications} postulaciones, ${result.contacts} contacto(s), ` +
        `${result.interviews} entrevista(s), ${result.jobPostings} vacante(s) importada(s), ` +
        `${result.documents} documento(s) y ${result.checklistItems} paso(s) de checklist. No se escribió nada.`,
    );
    return;
  }

  console.log(
    `Cuenta demo de entrevista ${result.existed ? 'recreada' : 'creada'}: ${result.email}`,
  );
  console.log(
    `Dataset: ${result.applications} postulaciones, ${result.contacts} contacto(s), ${result.interviews} entrevista(s), ` +
      `${result.jobPostings} vacante(s) importada(s), ${result.documents} documento(s), ${result.checklistItems} paso(s) de checklist.`,
  );

  if (result.generatedPassword) {
    console.log(
      `Contraseña temporal (se muestra una sola vez): ${result.generatedPassword}`,
    );
  }

  console.log(
    'Al terminar la entrevista, borra la cuenta con: npm run db:demo-interview:delete',
  );
}

main()
  .catch((error: unknown) => {
    console.error(
      'No se pudo gestionar la cuenta demo de entrevista:',
      error instanceof Error ? error.message : error,
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
