import { z } from 'zod';

/**
 * Valor de ejemplo que viene en `.env.example`.
 *
 * Si alguien copia el archivo y olvida cambiarlo, la app arrancaría con un
 * secreto público: cualquiera podría firmar tokens válidos. Por eso se rechaza
 * de forma explícita, incluso en desarrollo.
 */
const JWT_SECRET_PLACEHOLDER =
  'reemplaza-esto-con-la-salida-de-openssl-rand-hex-32';

/** Valores típicos de tutorial que nunca deben llegar a producción. */
const JWT_SECRET_DEBILES = new Set([
  'secret',
  'secret123',
  'changeme',
  'your-secret-key',
  'supersecret',
]);

/**
 * `DATABASE_URL` debe ser una URL de PostgreSQL, no cualquier cadena.
 *
 * `new URL()` valida la forma (host, puerto, etc.). El regex comprueba el
 * esquema porque `postgres://` no es un esquema "especial" para el parser y
 * queremos fallar pronto si alguien pega una URL de otro motor.
 */
const databaseUrlSchema = z
  .string()
  .min(1, 'DATABASE_URL es obligatoria')
  .refine(
    (value) => /^postgres(ql)?:\/\//.test(value),
    'DATABASE_URL debe empezar por postgres:// o postgresql://',
  )
  .refine((value) => {
    try {
      new URL(value);
      return true;
    } catch {
      return false;
    }
  }, 'DATABASE_URL no es una URL válida');

/**
 * Lista de orígenes permitidos por CORS.
 *
 * Se normaliza con `new URL(...).origin` para aceptar el valor tal cual lo
 * escribe el navegador. Una ruta o una barra final se rechazan: un origen CORS
 * es solo esquema + host + puerto, nunca una URL completa.
 */
const corsOriginsSchema = z
  .string()
  .default('')
  .transform((value, ctx) => {
    const origins: string[] = [];

    for (const raw of value.split(',')) {
      const candidate = raw.trim();

      if (!candidate) {
        continue;
      }

      try {
        const parsed = new URL(candidate);

        if (parsed.origin !== candidate) {
          ctx.addIssue({
            code: 'custom',
            message: `CORS_ORIGINS debe contener orígenes sin ruta: ${candidate}`,
          });
          continue;
        }

        origins.push(parsed.origin);
      } catch {
        ctx.addIssue({
          code: 'custom',
          message: `Origen CORS inválido: ${candidate}`,
        });
      }
    }

    return [...new Set(origins)];
  });

/**
 * Esquema de variables de entorno.
 *
 * Se valida una sola vez al importar este módulo. Si algo falta o es inválido,
 * el proceso termina antes de abrir el puerto, que es más seguro que arrancar
 * a medias y fallar en la primera petición.
 */
const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'production', 'test'])
      .default('development'),
    PORT: z.coerce.number().int().positive().max(65535).default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    CORS_ORIGINS: corsOriginsSchema,
    DATABASE_URL: databaseUrlSchema,
    // Solo lo lee `npm run db:cleanup`: en producción hay que habilitarlo de
    // forma explícita para que un cron pueda borrar cuentas demo.
    ALLOW_DEMO_CLEANUP: z.enum(['0', '1']).default('0'),
    // Solo lo lee `npm run db:demo-interview` (script del dueño, fuera de
    // Render): en producción debe valer '1' para generar la cuenta demo.
    ALLOW_DEMO_ACCOUNT_SEED: z.enum(['0', '1']).default('0'),
    // Correo (solo en el servidor) cuya cuenta alimenta el contador público
    // de la home. Opcional: sin él, el contador suma todas las cuentas.
    // Nunca se expone en la respuesta: el endpoint solo devuelve el número.
    COUNTER_USER_EMAIL: z
      .string()
      .email('COUNTER_USER_EMAIL debe ser un correo válido')
      .transform((value) => value.trim().toLowerCase())
      .optional(),
    JWT_SECRET: z
      .string()
      .min(32, 'JWT_SECRET debe tener al menos 32 caracteres')
      .refine(
        (value) => value !== JWT_SECRET_PLACEHOLDER,
        'JWT_SECRET sigue siendo el valor de ejemplo. Genera uno con "openssl rand -hex 32"',
      ),
  })
  .superRefine((value, ctx) => {
    // En producción se añaden comprobaciones que no queremos imponer en tests
    // ni en desarrollo, donde un secreto corto es aceptable.
    if (value.NODE_ENV !== 'production') {
      return;
    }

    if (JWT_SECRET_DEBILES.has(value.JWT_SECRET.toLowerCase())) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_SECRET'],
        message: 'JWT_SECRET es demasiado débil para producción',
      });
    }
  });

const result = envSchema.safeParse(process.env);

if (!result.success) {
  console.error('\n❌ Variables de entorno inválidas:\n');
  console.error(z.prettifyError(result.error));
  console.error(
    '\nRevisa .env.example y el README (sección "Variables de entorno").\n',
  );
  process.exit(1);
}

/** Variables ya validadas y con los tipos correctos. */
export const env = result.data;
