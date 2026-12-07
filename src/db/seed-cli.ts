import { pool } from './pool.js';
import { DEMO_USER, seedDemo } from './seed.js';

/**
 * CLI del seed.
 *
 * Se separa de `seed.ts` para que los tests puedan importar `seedDemo` sin
 * ejecutar nada al cargar el módulo.
 */
async function main(): Promise<void> {
  const result = await seedDemo();

  console.log('Seed demo listo.');
  console.log(`  Usuario: ${result.email}`);
  console.log(`  Contraseña: ${DEMO_USER.password}`);
  console.log(`  Postulaciones: ${result.postulaciones}`);
  console.log(`  Contactos: ${result.contactos}`);
  console.log(`  Entrevistas: ${result.entrevistas}`);
}

main()
  .catch((error: unknown) => {
    console.error(
      'No se pudo ejecutar el seed:',
      error instanceof Error ? error.message : error,
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
