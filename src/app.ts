import { randomUUID } from 'node:crypto';
import cors, { type CorsOptions } from 'cors';
import express, { type RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env.js';
import { pool } from './db/pool.js';
import { openapiDocument } from './docs/spec.js';
import { logger } from './lib/logger.js';
import { errorHandler } from './middleware/error.js';
import { applicationsRouter } from './modules/applications/routes.js';
import { authRouter, meRouter } from './modules/auth/routes.js';
import { jobPostingsRouter } from './modules/job-postings/routes.js';
import { profileRouter } from './modules/profile/routes.js';
import {
  publicCounterRouter,
  publicStatsRouter,
  statsRouter,
} from './modules/stats/routes.js';

/**
 * App de Express, separada de `server.ts` a propósito.
 *
 * `server.ts` solo abre el puerto; aquí se monta todo lo demás. Esa separación
 * permite que los tests importen `app` y usen Supertest sin escuchar en un
 * puerto real.
 */
export const app = express();

// Render coloca la app detrás de un proxy. Sin esto, `req.ip` sería la IP del
// proxy y el rate limit castigaría a todos los clientes por igual.
app.set('trust proxy', 1);

// Oculta la cabecera "X-Powered-By: Express" para no revelar el stack.
app.disable('x-powered-by');

/**
 * Orígenes permitidos por CORS.
 *
 * En desarrollo y tests se permite Astro en `http://localhost:4321`. En
 * producción `CORS_ORIGINS` debe definirse en Render; si queda vacío, solo se
 * aceptan peticiones sin `Origin` (curl, health checks) o del mismo origen.
 */
const allowedOrigins =
  env.CORS_ORIGINS.length > 0
    ? env.CORS_ORIGINS
    : env.NODE_ENV === 'production'
      ? []
      : ['http://localhost:4321'];

const corsOptions: CorsOptions = {
  origin(origin, callback) {
    // Sin `Origin` no hay navegador que bloquear: curl, health checks y
    // llamadas servidor a servidor deben seguir funcionando.
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
      return;
    }

    callback(null, false);
  },
  methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
  // Permite al frontend leer el id de correlación de sus peticiones.
  exposedHeaders: ['X-Request-Id'],
  maxAge: 86_400,
  // La autenticación viaja en `Authorization`, no en cookies.
  credentials: false,
};

/** Formato aceptado para reutilizar un id de correlación del cliente. */
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

/**
 * Logging HTTP estructurado.
 *
 * Cada petición recibe un `req.id` que se devuelve en `X-Request-Id`. Si el
 * cliente manda uno válido se respeta; si no, se genera un UUID. Los chequeos
 * de salud se excluyen para no llenar los logs de Render.
 */
const httpLogger = pinoHttp({
  logger,
  genReqId(req, res) {
    const incoming = req.headers['x-request-id'];
    const id =
      typeof incoming === 'string' && REQUEST_ID_PATTERN.test(incoming)
        ? incoming
        : randomUUID();

    res.setHeader('X-Request-Id', id);
    return id;
  },
  autoLogging: {
    ignore: (req) => {
      const path = req.url?.split('?')[0];
      return path === '/health' || path === '/ready' || path === '/health/ready';
    },
  },
  // Los serializers por defecto vuelcan todas las cabeceras, incluida la CSP
  // completa en cada respuesta. Aquí solo queda lo útil para diagnosticar.
  serializers: {
    req(req) {
      return {
        id: req.id,
        method: req.method,
        // Sin query string: puede llevar correos, filtros o tokens que no
        // queremos persistir en los logs de Render.
        url: req.url?.split('?')[0],
        remoteAddress: req.remoteAddress,
      };
    },
    res(res) {
      return { statusCode: res.statusCode };
    },
    /**
     * Los errores de `pg` incluyen `detail`, `hint`, `constraint` y otros
     * campos con SQL, nombres de tablas y a veces valores de filas. Para
     * diagnosticar basta con tipo, mensaje, código y stack.
     */
    err(error) {
      if (!(error instanceof Error)) {
        return error;
      }

      const { name, message, stack, code } = error as Error & {
        code?: unknown;
      };

      return { type: name, message, stack, code };
    },
  },
  // Nivel por severidad de la respuesta: error del servidor (o excepción)
  // -> `error`; errores del cliente (4xx) -> `warn`; el resto -> `info`,
  // para que los logs de Render no se llenen de ruido normal al nivel alto.
  customLogLevel(_req, res, error) {
    if (error || res.statusCode >= 500) {
      return 'error';
    }

    if (res.statusCode >= 400) {
      return 'warn';
    }

    return 'info';
  },
});

// El logger va primero para que toda petición tenga id y quede registrada,
// incluso si falla en CORS o en la validación del cuerpo.
app.use(httpLogger);
app.use(cors(corsOptions));

/**
 * Helmet agrega cabeceras de seguridad (CSP, nosniff, etc.).
 *
 * Swagger UI inyecta estilos y un script de arranque inline, así que la CSP
 * estricta por defecto deja `/docs` en blanco. Se usa una política específica
 * solo para esa ruta: `'unsafe-inline'` no se aplica al resto de la API.
 *
 * `upgrade-insecure-requests: null` desactiva esa directiva en `/docs`; sin
 * esto, el navegador intentaría cargar los assets de Swagger por HTTPS también
 * en `http://localhost:3000/docs`.
 */
const defaultHelmet = helmet();
const docsHelmet = helmet({
  contentSecurityPolicy: {
    directives: {
      'script-src': ["'self'", "'unsafe-inline'"],
      'style-src': ["'self'", "'unsafe-inline'"],
      'img-src': ["'self'", 'data:'],
      'upgrade-insecure-requests': null,
    },
  },
});

app.use((req, res, next) => {
  if (req.path === '/docs' || req.path.startsWith('/docs/')) {
    docsHelmet(req, res, next);
    return;
  }

  defaultHelmet(req, res, next);
});

// Parsea JSON y limita el cuerpo a 100 KB. Un cuerpo mayor responde 413.
// Sin este middleware, `req.body` sería `undefined` en las rutas POST.
app.use(express.json({ limit: '100kb' }));

/**
 * Límite de intentos para registro y login.
 *
 * 20 intentos por IP cada 15 minutos. Frena fuerza bruta contra contraseñas y
 * creación masiva de cuentas. Es memoria del proceso: si algún día se ejecutan
 * varias instancias, habría que moverlo a un almacén compartido (Redis).
 */
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Demasiados intentos. Intenta de nuevo más tarde.' },
});

/**
 * Límite para los agregados públicos.
 *
 * 60 peticiones por IP por minuto es holgado para una visita normal y evita
 * que un scraper golpee la base en cada request. La respuesta ya incluye
 * `Cache-Control`, así que el navegador también colabora.
 */
const publicStatsLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Demasiadas solicitudes. Intenta de nuevo más tarde.' },
});

/**
 * Límite para las rutas de readiness (`/ready` y su alias `/health/ready`).
 *
 * A diferencia de `/health`, readiness hace un `SELECT 1` contra el pool
 * (máx. 10 conexiones): sin límite, martillearlo agota las conexiones y
 * deja sin base de datos al resto de la API. 30/min por IP es holgado
 * para los chequeos de la plataforma y corta el abuso.
 */
const readinessLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Demasiadas solicitudes. Intenta de nuevo más tarde.' },
});

/**
 * Liveness: responde mientras el proceso esté vivo.
 *
 * No consulta la base de datos a propósito. Si la BD cae, el proceso sigue
 * sano y no queremos que Render lo reinicie en bucle.
 */
app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

/**
 * Readiness: comprueba que la API puede hablar con PostgreSQL.
 *
 * `SELECT 1` es la consulta más barata posible. Es útil con Neon porque el
 * compute escala a cero: la primera consulta del día puede tardar en despertar.
 */
const readiness: RequestHandler = async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ready' });
  } catch (error) {
    logger.error({ err: error }, 'Base de datos no disponible');
    res.status(503).json({ status: 'not_ready' });
  }
};

app.get('/ready', readinessLimiter, readiness);
// Alias con la convención de Render/kubernetes; `/ready` se mantiene por
// compatibilidad con lo ya documentado.
app.get('/health/ready', readinessLimiter, readiness);

// Rutas de autenticación. El limitador solo aplica a este prefijo.
app.use('/auth', authLimiter, authRouter);

// `/me` vive fuera de `/auth` a propósito: es el recurso del usuario actual.
app.use(meRouter);

// Perfil profesional del usuario (alimenta las plantillas de documentos).
app.use('/me/profile', profileRouter);

// CRUD de postulaciones; el router aplica `requireAuth` a todas sus rutas.
app.use('/applications', applicationsRouter);

// Vacantes importadas por URL (post-v1); el router también exige auth.
app.use('/job-postings', jobPostingsRouter);

// Estadísticas privadas y agregados públicos sin datos personales.
app.use('/stats', statsRouter);
app.use('/public/stats', publicStatsLimiter, publicStatsRouter);
app.use('/public/counter', publicStatsLimiter, publicCounterRouter);

// Documentación interactiva y especificación descargable. Son públicas y se
// montan antes del 404 para que no las capture la ruta comodín.
app.use(
  '/docs',
  ...swaggerUi.serve,
  swaggerUi.setup(openapiDocument, { customSiteTitle: 'Postula API' }),
);

app.get('/openapi.json', (_req, res) => {
  res.json(openapiDocument);
});

// Cualquier ruta no registrada responde JSON en vez de HTML.
app.use((_req, res) => {
  res.status(404).json({ error: 'Ruta no encontrada' });
});

// SIEMPRE al final: Express solo envía a este middleware los errores lanzados
// por las rutas y middlewares anteriores.
app.use(errorHandler);
