import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import type { JsonObject } from 'swagger-ui-express';

/**
 * Carga de la especificación OpenAPI.
 *
 * El YAML vive en `docs/` (fuera de `src/`) para que sea legible y editable sin
 * tocar código. La ruta es relativa a este archivo, así funciona igual desde
 * `src/docs/spec.ts` (tests y desarrollo) y desde `dist/docs/spec.js`
 * (producción): en ambos casos `../../docs/openapi.yaml` apunta a la raíz del
 * proyecto.
 *
 * Se lee una sola vez al importar el módulo: el archivo no cambia en caliente y
 * no tiene sentido leerlo en cada petición.
 */
const specPath = fileURLToPath(
  new URL('../../docs/openapi.yaml', import.meta.url),
);

export const openapiDocument = parse(
  readFileSync(specPath, 'utf8'),
) as JsonObject;
