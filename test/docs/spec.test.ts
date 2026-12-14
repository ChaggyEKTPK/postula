import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { openapiDocument } from '../../src/docs/spec.js';
import {
  ESTADOS,
  MODALIDADES,
} from '../../src/modules/applications/schemas.js';
import {
  MODALIDADES_ENTREVISTA,
  RESULTADOS_ENTREVISTA,
} from '../../src/modules/interviews/schemas.js';

/**
 * Pruebas unitarias del contrato OpenAPI.
 *
 * No levantan servidor ni tocan la base de datos: validan que el YAML parsea y
 * que su estructura sigue siendo coherente con el código. Si se agrega un
 * endpoint o un enum, estas pruebas obligan a actualizar la especificación.
 */

type Operation = {
  operationId?: string;
  tags?: string[];
  security?: Array<Record<string, string[]>>;
  responses?: Record<string, unknown>;
};

type Schema = Record<string, unknown> & {
  enum?: unknown[];
  properties?: Record<string, unknown>;
};

type Spec = {
  openapi: string;
  info: { title?: string; version?: string; description?: string };
  servers?: Array<{ url: string }>;
  tags?: Array<{ name: string }>;
  security?: Array<Record<string, string[]>>;
  paths: Record<string, Record<string, unknown>>;
  components: {
    securitySchemes?: Record<string, Record<string, unknown>>;
    schemas: Record<string, Schema>;
  };
};

const spec = openapiDocument as unknown as Spec;

const METHODS = ['get', 'post', 'patch', 'delete', 'put'] as const;

type Found = { path: string; method: string; operation: Operation };

function operations(): Found[] {
  return Object.entries(spec.paths).flatMap(([path, item]) =>
    METHODS.filter((method) => item[method] !== undefined).map((method) => ({
      path,
      method: method.toUpperCase(),
      operation: item[method] as Operation,
    })),
  );
}

/** Resuelve un JSON Pointer local (`#/components/...`). */
function resolveRef(ref: string): unknown {
  if (!ref.startsWith('#/')) {
    return undefined;
  }

  return ref
    .slice(2)
    .split('/')
    .reduce<unknown>((current, key) => {
      if (current && typeof current === 'object' && key in current) {
        return (current as Record<string, unknown>)[key];
      }

      return undefined;
    }, spec);
}

function collectRefs(value: unknown, refs: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectRefs(item, refs);
    }
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      if (key === '$ref' && typeof child === 'string') {
        refs.push(child);
      } else {
        collectRefs(child, refs);
      }
    }
  }

  return refs;
}

const EXPECTED_OPERATIONS = [
  'GET /health',
  'GET /ready',
  'GET /health/ready',
  'POST /auth/register',
  'POST /auth/login',
  'GET /me',
  'DELETE /me',
  'POST /me/password',
  'GET /me/profile',
  'PUT /me/profile',
  'GET /applications/export.csv',
  'GET /applications',
  'POST /applications',
  'GET /applications/{id}',
  'PATCH /applications/{id}',
  'DELETE /applications/{id}',
  'PATCH /applications/{id}/estado',
  'GET /applications/{id}/events',
  'GET /applications/{id}/contacts',
  'POST /applications/{id}/contacts',
  'PATCH /applications/{id}/contacts/{contactId}',
  'DELETE /applications/{id}/contacts/{contactId}',
  'GET /applications/{id}/interviews',
  'POST /applications/{id}/interviews',
  'PATCH /applications/{id}/interviews/{interviewId}',
  'DELETE /applications/{id}/interviews/{interviewId}',
  'GET /applications/{id}/documents',
  'POST /applications/{id}/documents',
  'PATCH /applications/{id}/documents/{documentId}',
  'DELETE /applications/{id}/documents/{documentId}',
  'GET /applications/{id}/documents/{documentId}/versions',
  'POST /applications/{id}/documents/{documentId}/versions/{versionId}/restore',
  'GET /applications/{id}/checklist',
  'POST /applications/{id}/checklist',
  'PATCH /applications/{id}/checklist/{itemId}',
  'DELETE /applications/{id}/checklist/{itemId}',
  'POST /job-postings/import-url',
  'GET /job-postings',
  'GET /job-postings/{id}',
  'POST /job-postings/{id}/applications',
  'GET /stats',
  'GET /public/stats',
  'GET /public/counter',
].sort();

const PUBLIC_OPERATIONS = new Set([
  'GET /health',
  'GET /ready',
  'GET /health/ready',
  'POST /auth/register',
  'POST /auth/login',
  'GET /public/stats',
  'GET /public/counter',
]);

describe('especificación OpenAPI', () => {
  it('parsea y declara OpenAPI 3.1', () => {
    expect(spec.openapi).toMatch(/^3\.1\.\d+$/);
  });

  it('tiene metadatos completos y la misma versión que package.json', () => {
    const pkg = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
    ) as { version: string };

    expect(spec.info.title).toBeTruthy();
    expect(spec.info.description).toBeTruthy();
    expect(spec.info.version).toBe(pkg.version);
    expect(spec.servers?.length).toBeGreaterThanOrEqual(2);
    expect(spec.servers?.some((server) => server.url.includes('localhost'))).toBe(
      true,
    );
    expect(
      spec.servers?.some((server) => server.url.includes('onrender.com')),
    ).toBe(true);
  });

  it('declara bearerAuth como JWT HTTP', () => {
    expect(spec.components.securitySchemes?.bearerAuth).toEqual({
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
      description: expect.any(String),
    });
  });

  it('documenta exactamente las operaciones implementadas', () => {
    const actual = operations()
      .map(({ method, path }) => `${method} ${path}`)
      .sort();

    expect(actual).toEqual(EXPECTED_OPERATIONS);
  });

  it('todas las operaciones declaran al menos una respuesta 2xx', () => {
    for (const { method, path, operation } of operations()) {
      const responses = Object.keys(operation.responses ?? {});

      expect(
        responses.some((code) => /^2\d\d$/.test(code)),
        `${method} ${path} no tiene respuesta 2xx`,
      ).toBe(true);
    }
  });

  it('todos los $ref apuntan a componentes existentes', () => {
    const refs = collectRefs(spec);

    expect(refs.length).toBeGreaterThan(0);

    for (const ref of refs) {
      expect(ref.startsWith('#/components/'), `${ref} no es local`).toBe(true);
      expect(resolveRef(ref), `${ref} no existe`).toBeDefined();
    }
  });

  it('los enums coinciden con las constantes del código', () => {
    expect(spec.components.schemas.Estado?.enum).toEqual([...ESTADOS]);
    expect(spec.components.schemas.Modalidad?.enum).toEqual([...MODALIDADES]);
    expect(spec.components.schemas.ModalidadEntrevista?.enum).toEqual([
      ...MODALIDADES_ENTREVISTA,
    ]);
    expect(spec.components.schemas.ResultadoEntrevista?.enum).toEqual([
      ...RESULTADOS_ENTREVISTA,
    ]);
  });

  it('solo las operaciones públicas quedan sin bearerAuth', () => {
    for (const { method, path, operation } of operations()) {
      const effective = operation.security ?? spec.security ?? [];

      if (PUBLIC_OPERATIONS.has(`${method} ${path}`)) {
        expect(effective, `${method} ${path} debería ser público`).toEqual([]);
      } else {
        expect(
          effective,
          `${method} ${path} debería exigir bearerAuth`,
        ).toContainEqual({ bearerAuth: [] });
      }
    }
  });

  it('PublicStats solo expone agregados', () => {
    const publicStats = spec.components.schemas.PublicStats;

    expect(publicStats?.additionalProperties).toBe(false);
    expect(Object.keys(publicStats?.properties ?? {}).sort()).toEqual([
      'actualizado_en',
      'empresas',
      'entrevistas',
      'ofertas',
      'postulaciones',
    ]);
  });

  it('los operationId son únicos y los tags están declarados', () => {
    const found = operations();
    const ids = found.map(({ operation }) => operation.operationId);
    const declaredTags = new Set((spec.tags ?? []).map((tag) => tag.name));

    expect(ids.every((id) => typeof id === 'string' && id.length > 0)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);

    for (const { method, path, operation } of found) {
      for (const tag of operation.tags ?? []) {
        expect(
          declaredTags.has(tag),
          `${method} ${path} usa el tag no declarado ${tag}`,
        ).toBe(true);
      }
    }
  });

  it('no filtra credenciales ni detalles internos en los ejemplos', () => {
    const serialized = JSON.stringify(spec);

    expect(serialized).not.toMatch(/postgres:\/\//i);
    expect(serialized).not.toMatch(/JWT_SECRET/);
    expect(serialized).not.toMatch(/password_hash/);
  });
});
