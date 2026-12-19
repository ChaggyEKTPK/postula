import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { app } from '../../src/app.js';
import { pool } from '../../src/db/pool.js';
import { errorHandler } from '../../src/middleware/error.js';
import {
  isPrivateAddress,
} from '../../src/modules/job-postings/fetch.js';
import { buildDocumentTemplate } from '../../src/modules/documents/service.js';
import { parseJobPosting } from '../../src/modules/job-postings/parse.js';
import { auth, crearPostulacion, crearUsuario, TEST_PASSWORD } from '../helpers.js';

/**
 * Documento de tests en rojo (fase previa a los arreglos).
 *
 * Cada caso fija el comportamiento DESEADO frente a un punto débil ya
 * confirmado en la auditoría, así que hoy deben FALLAR contra el código
 * actual y pasar cuando se aplique el arreglo correspondiente. No prueban
 * red externa ni races: todo es determinista (parseo puro, guardas de IP,
 * integración HTTP local y el manejador de errores).
 *
 * Contratos aún por fijar al arreglar (los umbrales/códigos exactos pueden
 * ajustarse ahí): retención de versiones de documento (10), límite de
 * peticiones a `/ready` (al menos un 429 en 61), y el 4xx concreto para
 * FK `23503` y para `DELETE /me` sin re-autenticación (aquí solo se exige
 * que no sea el resultado inseguro actual).
 */

const PREFIJO = 'test-audit-break-';
const sufijo = Date.now();
const emailA = `${PREFIJO}a-${sufijo}@example.com`;
const emailB = `${PREFIJO}b-${sufijo}@example.com`;
const emailC = `${PREFIJO}c-${sufijo}@example.com`;

let tokenA = '';
let tokenB = '';

beforeAll(async () => {
  tokenA = await crearUsuario(emailA);
  tokenB = await crearUsuario(emailB);
});

afterAll(async () => {
  // El prefijo es único de este archivo: el DELETE en cascada limpia
  // usuarios, postulaciones, documentos y vacantes creados por los casos.
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`${PREFIJO}%`]);
  await pool.end();
});

/** HTML mínimo con un JSON-LD de vacante, igual que en `parse.test.ts`. */
function htmlWithLdJson(data: unknown): string {
  return [
    '<html><head><title>Portal de empleo</title>',
    `<script type="application/ld+json">${JSON.stringify(data)}</script>`,
    '</head><body></body></html>',
  ].join('');
}

/** Vacante base válida; cada caso sobrescribe solo el campo que rompe. */
const JOB_LD = {
  '@context': 'https://schema.org',
  '@type': 'JobPosting',
  title: 'Backend Developer',
  hiringOrganization: { '@type': 'Organization', name: 'Acme SA' },
  description: '<p>Buscamos backend.</p>',
};

describe('import-url: entidades HTML fuera de rango no deben romper el parseo', () => {
  it('tolera una entidad decimal mayor que el máximo Unicode (&#1114112;)', () => {
    // Hoy `String.fromCodePoint(1114112)` lanza RangeError dentro de
    // `decodeEntities` y la petición completa termina en 500.
    const parsed = parseJobPosting(
      htmlWithLdJson({ ...JOB_LD, title: 'Backend &#1114112; Developer' }),
    );

    expect(parsed).not.toBeNull();
    expect(parsed!.title).toContain('Backend');
    expect(parsed!.title).toContain('Developer');
  });

  it('tolera una entidad hexadecimal fuera de rango (&#x110000;)', () => {
    const parsed = parseJobPosting(
      htmlWithLdJson({
        ...JOB_LD,
        description: '<p>Oferta &#x110000; vigente</p>',
      }),
    );

    expect(parsed).not.toBeNull();
    expect(parsed!.description).toContain('Oferta');
    expect(parsed!.description).toContain('vigente');
  });
});

describe('SSRF: rangos IPv6 con IPv4 privada embebida deben bloquearse', () => {
  it.each([
    ['2002:7f00:1::1', '6to4 con 127.0.0.1 embebida'],
    ['::127.0.0.1', 'compatible IPv4 con loopback'],
    ['2001::1', 'prefijo Teredo 2001::/32'],
  ])('bloquea %s (%s)', (ip) => {
    // Hoy `isPrivateIpv6` solo cubre link-local, únicas locales, multicast,
    // documentación y mapeadas `::ffff:`; estos tres cuelan como públicas.
    expect(isPrivateAddress(ip)).toBe(true);
  });
});

describe('CSV: las fórmulas de planilla no deben ejecutarse al abrir el export', () => {
  it('neutraliza celdas que empiezan con =, +, - o @', async () => {
    // Una empresa/nota así llega de una vacante importada o pegada a mano;
    // al abrir el CSV en Excel/Sheets la celda se ejecutaría como fórmula.
    await crearPostulacion(tokenA, {
      empresa: '=2+2',
      puesto: 'Backend',
      notas: '@SUM(1+1)',
    });

    const response = await request(app)
      .get('/applications/export.csv')
      .set(auth(tokenA));

    expect(response.status).toBe(200);
    // Ninguna celda puede arrancar con esos caracteres (con o sin comillas).
    expect(response.text).not.toMatch(/(^|,)"?[=+\-@]/m);
  });
});

describe('PATCH /applications/:id: limpiar un campo con cadena vacía', () => {
  it('convierte notas="" en null en vez de ignorar el cambio', async () => {
    // Hoy `emptyToUndefined` convierte "" en undefined: el PATCH se trata
    // como "sin cambios" (400 si es el único campo) y no hay forma de
    // limpiar un campo opcional desde la API.
    const id = await crearPostulacion(tokenA, {
      empresa: 'Acme',
      puesto: 'Backend',
      notas: 'nota inicial',
    });

    const response = await request(app)
      .patch(`/applications/${id}`)
      .set(auth(tokenA))
      .send({ notas: '' });

    expect(response.status).toBe(200);
    expect(response.body.application.notas).toBeNull();
  });
});

describe('PUT /me/profile: un envío parcial no debe borrar el resto del perfil', () => {
  it('conserva los campos omitidos en vez de guardarlos como null', async () => {
    // Contrato deseado: omitir un campo = conservarlo; enviar null = borrar.
    // Hoy todo lo omitido se guarda como null (pérdida silenciosa si el
    // cliente manda solo los campos que cambió, como haría un PATCH).
    await request(app)
      .put('/me/profile')
      .set(auth(tokenA))
      .send({ titulo: 'Backend', resumen: 'Resumen clave', ubicacion: 'CDMX' });

    const parcial = await request(app)
      .put('/me/profile')
      .set(auth(tokenA))
      .send({ titulo: 'Backend Senior' });

    expect(parcial.status).toBe(200);
    expect(parcial.body.profile.resumen).toBe('Resumen clave');
    expect(parcial.body.profile.ubicacion).toBe('CDMX');
  });
});

describe('sesiones: cambiar la contraseña debe invalidar los tokens ya emitidos', () => {
  it('el token anterior recibe 401 después del cambio', async () => {
    // Hoy el JWT no lleva versión ni fecha de emisión contrastable: el
    // token robado seguiría válido hasta 7 días aunque la víctima cambie
    // su contraseña precisamente por sospechar el robo.
    const cambio = await request(app)
      .post('/me/password')
      .set(auth(tokenB))
      .send({
        password_actual: TEST_PASSWORD,
        password_nueva: 'NuevaClave123!',
      });

    expect(cambio.status).toBe(204);

    const conTokenViejo = await request(app)
      .get('/me')
      .set(auth(tokenB));

    expect(conTokenViejo.status).toBe(401);
  });
});

describe('DELETE /me: borrar la cuenta debe exigir re-autenticación', () => {
  it('sin la contraseña actual no borra la cuenta (ni responde 204)', async () => {
    // Hoy basta el bearer: un token robado permite destruir la cuenta y
    // todos sus datos sin conocer la contraseña. Se crea un usuario
    // desechable solo para este caso porque el intento, si "funciona"
    // como hoy, lo elimina de verdad.
    const tokenC = await crearUsuario(emailC);

    const response = await request(app)
      .delete('/me')
      .set(auth(tokenC));

    expect([400, 401, 403]).toContain(response.status);
  });
});

describe('GET /job-postings/:id: la respuesta no debe exponer user_id', () => {
  it('omite el id interno del dueño en el JSON', async () => {
    // En `applications` las columnas públicas excluyen `user_id` a
    // propósito; en vacantes `COLUMNS` lo incluye y se filtra al cliente.
    const me = await request(app).get('/me').set(auth(tokenA));
    const userId = me.body.user.id as string;

    const insertada = await pool.query<{ id: string }>(
      `INSERT INTO job_postings (user_id, url, title)
       VALUES ($1, $2, $3) RETURNING id`,
      [userId, 'https://example.com/jobs/audit', 'Vacante audit'],
    );

    const response = await request(app)
      .get(`/job-postings/${insertada.rows[0]!.id}`)
      .set(auth(tokenA));

    expect(response.status).toBe(200);
    expect(response.body.jobPosting).not.toHaveProperty('user_id');
  });
});

describe('errores: una FK violada (23503) no debe terminar en 500', () => {
  it('el manejador central responde un 4xx ante un error de PostgreSQL 23503', () => {
    // Escenario real: la postulación se borra en otra pestaña entre el
    // chequeo de ownership y el INSERT del hijo; la FK revienta y hoy
    // `pg-errors.ts` solo traduce 23505/23514, así que cae al 500 genérico.
    const pgError = Object.assign(new Error('violates foreign key constraint'), {
      code: '23503',
    });

    interface FakeResponse {
      headersSent: boolean;
      statusCode: number;
      body: unknown;
      status(code: number): FakeResponse;
      json(body: unknown): FakeResponse;
    }
    const res: FakeResponse = {
      headersSent: false,
      statusCode: 0,
      body: undefined,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      },
    };
    const req = { log: { error: vi.fn() } };

    errorHandler(pgError, req as never, res as never, vi.fn() as never);

    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(res.statusCode).toBeLessThan(500);
  });
});

describe('documentos: las versiones guardadas deben tener retención acotada', () => {
  it('tras 12 ediciones quedan como máximo 10 snapshots', async () => {
    // Hoy cada edición guarda una snapshot completa (hasta 20_000
    // caracteres) sin tope: un usuario puede llenar la BD editando en
    // bucle, frenado solo por el límite de escrituras.
    const applicationId = await crearPostulacion(tokenA);

    const creado = await request(app)
      .post(`/applications/${applicationId}/documents`)
      .set(auth(tokenA))
      .send({ tipo: 'otro', titulo: 'Doc', contenido: 'v1' });
    const documentId = creado.body.document.id as string;

    for (let version = 2; version <= 13; version += 1) {
      await request(app)
        .patch(`/applications/${applicationId}/documents/${documentId}`)
        .set(auth(tokenA))
        .send({ contenido: `v${version}` });
    }

    const historial = await request(app)
      .get(`/applications/${applicationId}/documents/${documentId}/versions`)
      .set(auth(tokenA));

    expect(historial.status).toBe(200);
    expect(historial.body.versions.length).toBeLessThanOrEqual(10);
  });
});

describe('GET /ready: el chequeo de salud no debe poder agotar el pool', () => {
  it('aplica rate limit: aparece al menos un 429 en 61 peticiones', async () => {
    // Hoy `/ready` hace un SELECT 1 contra el pool (max 10 conexiones)
    // sin límite alguno: martillearlo deja sin conexiones al resto de la API.
    const statuses: number[] = [];

    for (let i = 0; i < 61; i += 1) {
      const response = await request(app).get('/ready');
      statuses.push(response.status);
    }

    expect(statuses).toContain(429);
  });
});

describe('import-url: un salario JSON-LD fuera del rango integer no debe romper al guardar', () => {
  it('descarta el salario en vez de devolver un valor que Postgres rechazará', () => {
    // Hoy `salaryOf` solo exige finito y > 0: 99999999999 supera el máximo
    // int32 (2147483647) de la columna y el INSERT truena con SQLSTATE
    // 22003, que ningún manejador traduce → 500. Contrato deseado: la
    // vacante sí se importa, pero el salario fuera de rango se descarta
    // (null = "sin salario conocido"), igual que un salario inválido.
    const parsed = parseJobPosting(
      htmlWithLdJson({
        ...JOB_LD,
        baseSalary: {
          '@type': 'MonetaryAmount',
          currency: 'MXN',
          value: 99_999_999_999,
        },
      }),
    );

    expect(parsed).not.toBeNull();
    expect(parsed!.salaryMin).toBeNull();
    expect(parsed!.salaryMax).toBeNull();
  });
});

describe('import-url: un redirect con Location malformado debe dar 502, no 500', () => {
  // `fetch` se sustituye por un stub (mismo patrón que
  // test/job-postings/import.test.ts); la IP literal pública evita DNS.
  const PUBLIC_URL = 'https://93.184.216.1/vacante/redirect-malformado';
  const fetchMock = vi.fn();

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('responde 502 cuando el sitio importa un Location inválido', async () => {
    // Hoy `new URL(location, url.href)` (fetch.ts) no tiene try/catch:
    // el TypeError burbuja crudo al manejador central → 500.
    fetchMock.mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: 'http://[invalid' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const response = await request(app)
      .post('/job-postings/import-url')
      .set(auth(tokenA))
      .send({ url: PUBLIC_URL });

    expect(response.status).toBe(502);
  });
});

describe('import-url: un corte a mitad del cuerpo debe dar 502, no 500', () => {
  const PUBLIC_URL = 'https://93.184.216.1/vacante/cuerpo-cortado';
  const fetchMock = vi.fn();

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('responde 502 cuando la lectura del stream rechaza (slow-drip/timeout)', async () => {
    // El try/catch de fetch.ts solo envuelve la llamada inicial; el
    // bucle `reader.read()` queda fuera, así que un timeout de
    // AbortSignal o un corte de conexión a mitad del cuerpo termina
    // en 500 en vez del 502 "la URL tardó demasiado" ya previsto.
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        // Llega un primer chunk válido y luego el cuerpo se corta.
        controller.enqueue(new TextEncoder().encode('<html><head>'));
        controller.error(new Error('connection reset'));
      },
    });
    fetchMock.mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const response = await request(app)
      .post('/job-postings/import-url')
      .set(auth(tokenA))
      .send({ url: PUBLIC_URL });

    expect(response.status).toBe(502);
  });
});

describe('documentos: el salario máximo solo también debe aparecer en la plantilla', () => {
  it('muestra el máximo cuando salario_min es null en vez de "a convenir"', () => {
    // Hoy `salaryText` solo mira salario_max si salario_min existe: con
    // únicamente el máximo guardado, la plantilla dice "a convenir" y
    // pierde un dato que sí está en la postulación.
    const texto = buildDocumentTemplate('cv', {
      empresa: 'Acme SA',
      puesto: 'Backend Developer',
      url: null,
      modalidad: 'remoto',
      ubicacion: 'CDMX',
      salario_min: null,
      salario_max: 50000,
      moneda: 'MXN',
      notas: null,
    });

    expect(texto).toContain('50000');
    expect(texto).not.toContain('a convenir');
  });
});
