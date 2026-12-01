import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Carga .env y define valores por defecto antes de importar `src/`.
    setupFiles: ['./test/setup.ts'],
    environment: 'node',
    // bcrypt con coste 12 tarda ~300 ms por hash; damos margen en CI.
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
