import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { env } from '../../src/config/env.js';
import {
  assertDemoCleanupTarget,
  assertLocalDatabase,
} from '../../src/db/safety.js';

/**
 * Guardas de los scripts que escriben datos.
 *
 * Se muta el objeto `env` (ya validado) y se restaura en `afterEach`: así se
 * prueban las combinaciones de entorno y host sin arrancar procesos nuevos.
 * Vitest aísla cada archivo en su propio worker, por lo que la mutación no
 * afecta a los tests de integración.
 */

const ORIGINAL = {
  NODE_ENV: env.NODE_ENV,
  DATABASE_URL: env.DATABASE_URL,
  ALLOW_DEMO_CLEANUP: env.ALLOW_DEMO_CLEANUP,
};

const HOST_LOCAL = 'postgres://postula:postula@localhost:5432/postula';
const HOST_REMOTO =
  'postgresql://usuario:password@ep-xxx.region.aws.neon.tech/neondb';

beforeEach(() => {
  env.NODE_ENV = 'development';
  env.DATABASE_URL = HOST_LOCAL;
  env.ALLOW_DEMO_CLEANUP = '0';
});

afterEach(() => {
  Object.assign(env, ORIGINAL);
});

describe('assertDemoCleanupTarget', () => {
  it('permite la limpieza en desarrollo contra una base local', () => {
    expect(() => assertDemoCleanupTarget('La limpieza')).not.toThrow();
  });

  it('rechaza un host remoto en desarrollo aunque exista la bandera', () => {
    env.DATABASE_URL = HOST_REMOTO;
    env.ALLOW_DEMO_CLEANUP = '1';

    expect(() => assertDemoCleanupTarget('La limpieza')).toThrow(
      'solo se permite contra una base local',
    );
  });

  it('exige la bandera explícita en producción', () => {
    env.NODE_ENV = 'production';
    env.DATABASE_URL = HOST_REMOTO;

    expect(() => assertDemoCleanupTarget('La limpieza')).toThrow(
      'ALLOW_DEMO_CLEANUP=1',
    );
  });

  it('permite la limpieza en producción con la bandera', () => {
    env.NODE_ENV = 'production';
    env.DATABASE_URL = HOST_REMOTO;
    env.ALLOW_DEMO_CLEANUP = '1';

    expect(() => assertDemoCleanupTarget('La limpieza')).not.toThrow();
  });
});

describe('assertLocalDatabase', () => {
  it('bloquea el seed en producción aunque la base sea local', () => {
    env.NODE_ENV = 'production';

    expect(() => assertLocalDatabase('El seed')).toThrow(
      'bloqueado en producción',
    );
  });

  it('bloquea el seed contra un host remoto en desarrollo', () => {
    env.DATABASE_URL = HOST_REMOTO;

    expect(() => assertLocalDatabase('El seed')).toThrow(
      'solo se permite contra una base local',
    );
  });
});
