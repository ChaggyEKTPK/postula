import { env } from '../config/env.js';

/**
 * Guardas para scripts que escriben datos de desarrollo.
 *
 * El seed y la limpieza crean o borran usuarios reales. Si el `.env` apunta a
 * Neon, ejecutarlos por error alteraría producción. Se exige una base local y
 * un entorno distinto de `production`.
 */

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * Exige que el host de `DATABASE_URL` sea local (`localhost`/loopback).
 *
 * Es la mitad "host" de las guardas de scripts; la otra mitad (el entorno)
 * la decide cada función exportada de este módulo.
 */
function assertLocalHost(action: string): void {
  const { hostname } = new URL(env.DATABASE_URL);

  if (!LOCAL_HOSTS.has(hostname)) {
    throw new Error(
      `${action} solo se permite contra una base local. Host actual: ${hostname}`,
    );
  }
}

/**
 * Guarda del seed: bloqueada en producción y contra hosts no locales.
 *
 * Se comprueban dos cosas independientes a propósito: un `.env` de
 * desarrollo apuntando a Neon tampoco puede recibir datos demo, porque el
 * host no es local aunque `NODE_ENV` no sea `production`.
 */
export function assertLocalDatabase(action: string): void {
  if (env.NODE_ENV === 'production') {
    throw new Error(`${action} está bloqueado en producción.`);
  }

  assertLocalHost(action);
}

/**
 * Guarda de la limpieza demo.
 *
 * A diferencia del seed, la limpieza tiene que poder ejecutarse contra la base
 * de producción: allí viven las cuentas efímeras que hay que retirar. Para no
 * convertir un `.env` de desarrollo apuntando a Neon en un borrado accidental,
 * en producción se exige `ALLOW_DEMO_CLEANUP=1` de forma deliberada.
 */
export function assertDemoCleanupTarget(action: string): void {
  if (env.NODE_ENV === 'production') {
    if (env.ALLOW_DEMO_CLEANUP === '1') {
      return;
    }

    throw new Error(
      `${action} está bloqueada en producción. Define ALLOW_DEMO_CLEANUP=1 para habilitarla.`,
    );
  }

  assertLocalHost(action);
}

/** `true` si el host de `DATABASE_URL` es local (`localhost`/loopback). */
export function isLocalDatabaseHost(): boolean {
  return LOCAL_HOSTS.has(new URL(env.DATABASE_URL).hostname);
}

/**
 * Guarda del script de la cuenta demo de entrevistas.
 *
 * Con `productionOnly` (lo que usa el CLI) exige las tres señales de
 * producción a la vez: `NODE_ENV=production`, `ALLOW_DEMO_ACCOUNT_SEED=1`
 * y un `DATABASE_URL` no local. Así el comando no puede crear la cuenta
 * compartida contra tu base de desarrollo por accidente, ni contra
 * producción sin la marca explícita del dueño.
 *
 * Sin `productionOnly` (tests) se comporta como el seed: solo local.
 */
export function assertDemoInterviewTarget(
  action: string,
  productionOnly: boolean,
): void {
  if (!productionOnly) {
    assertLocalDatabase(action);
    return;
  }

  if (env.NODE_ENV !== 'production') {
    throw new Error(
      `${action} solo puede ejecutarse en producción (NODE_ENV=production).`,
    );
  }

  if (env.ALLOW_DEMO_ACCOUNT_SEED !== '1') {
    throw new Error(
      `${action} requiere ALLOW_DEMO_ACCOUNT_SEED=1 en el entorno del comando.`,
    );
  }

  if (isLocalDatabaseHost()) {
    throw new Error(
      `${action} apunta a una base local: este comando es solo para producción.`,
    );
  }
}
