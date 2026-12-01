import { z } from 'zod';

/**
 * Estados del ciclo de vida de una postulación.
 *
 * Deben coincidir con el `CHECK` de `applications.estado` y el de
 * `application_events`. Si se agrega uno nuevo, hay que crear una migración.
 */
export const ESTADOS = [
  'guardada',
  'aplicado',
  'entrevista',
  'prueba',
  'oferta',
  'rechazo',
  'descartada',
] as const;

/** Modalidad del puesto (no confundir con la modalidad de una entrevista). */
export const MODALIDADES = ['remoto', 'hibrido', 'presencial'] as const;

export const estadoSchema = z.enum(ESTADOS);
export const modalidadSchema = z.enum(MODALIDADES);

/**
 * Fecha en formato ISO `YYYY-MM-DD`.
 *
 * Además del formato se comprueba que la fecha exista de verdad: `Date.parse`
 * acepta cosas como `2026-02-31` y las desborda al mes siguiente.
 */
const fechaSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato esperado: YYYY-MM-DD')
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return (
      !Number.isNaN(date.getTime()) &&
      date.toISOString().slice(0, 10) === value
    );
  }, 'La fecha no existe');

/**
 * URL opcional.
 *
 * La cadena vacía se trata como “sin URL” para que un formulario que envía
 * `""` no falle. Solo se aceptan http/https.
 */
const urlSchema = z.preprocess(
  (value) =>
    typeof value === 'string' && value.trim() === '' ? undefined : value,
  z
    .string()
    .trim()
    .max(2048, 'La URL es demasiado larga')
    .refine((value) => {
      try {
        const url = new URL(value);
        return url.protocol === 'http:' || url.protocol === 'https:';
      } catch {
        return false;
      }
    }, 'URL inválida')
    .optional(),
);

const salarioSchema = z
  .number()
  .int('El salario debe ser un entero')
  .min(0, 'El salario no puede ser negativo')
  .max(1_000_000_000, 'El salario es demasiado alto')
  .nullish();

/** Código ISO de 3 letras; se normaliza a mayúsculas. */
const monedaSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, 'La moneda debe ser un código de 3 letras')
  .optional();

/**
 * Campos editables de una postulación.
 *
 * `estado` no está aquí a propósito: solo cambia por
 * `PATCH /applications/:id/estado`, que garantiza el registro del evento.
 */
const camposBase = {
  empresa: z
    .string()
    .trim()
    .min(1, 'La empresa es obligatoria')
    .max(200, 'La empresa no puede superar 200 caracteres'),
  puesto: z
    .string()
    .trim()
    .min(1, 'El puesto es obligatorio')
    .max(200, 'El puesto no puede superar 200 caracteres'),
  url: urlSchema,
  modalidad: modalidadSchema.nullish(),
  ubicacion: z.string().trim().max(200).nullish(),
  salario_min: salarioSchema,
  salario_max: salarioSchema,
  moneda: monedaSchema,
  fuente: z.string().trim().max(100).nullish(),
  notas: z.string().trim().max(5000).nullish(),
  aplicado_en: fechaSchema.nullish(),
};

/** Regla que la base también aplica: el rango debe tener sentido. */
function validarRangoSalario(
  value: { salario_min?: number | null; salario_max?: number | null },
  ctx: z.RefinementCtx,
): void {
  if (
    value.salario_min != null &&
    value.salario_max != null &&
    value.salario_min > value.salario_max
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['salario_max'],
      message: 'salario_max debe ser mayor o igual que salario_min',
    });
  }
}

/**
 * Crear postulación.
 *
 * Se acepta un estado inicial (por ejemplo, registrar algo que ya aplicaste).
 * Si no viene, se usa `guardada`. En ambos casos el servicio crea el evento
 * `NULL → estado`.
 */
export const createApplicationSchema = z
  .strictObject({
    ...camposBase,
    estado: estadoSchema.default('guardada'),
    moneda: monedaSchema.default('MXN'),
  })
  .superRefine(validarRangoSalario);

/**
 * Editar postulación.
 *
 * - Todos los campos son opcionales, pero debe venir al menos uno.
 * - Es estricto: enviar `estado` (o un campo desconocido) responde 400 en vez
 *   de ignorarlo silenciosamente.
 */
export const updateApplicationSchema = z
  .strictObject(camposBase)
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Envía al menos un campo para actualizar',
  })
  .superRefine(validarRangoSalario);

/** Cambio de estado con nota opcional para el historial. */
export const updateStatusSchema = z.strictObject({
  estado: estadoSchema,
  nota: z.string().trim().max(2000).optional(),
});

/** Parámetro `:id`. */
export const applicationIdSchema = z.object({
  id: z.uuid('El id debe ser un UUID'),
});

/**
 * Filtros y paginación del listado.
 *
 * El cursor es opaco; se valida al decodificarlo en el servicio.
 */
export const listApplicationsQuerySchema = z.object({
  estado: estadoSchema.optional(),
  empresa: z.string().trim().max(200).optional(),
  desde: fechaSchema.optional(),
  hasta: fechaSchema.optional(),
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().max(500).optional(),
});

export type CreateApplicationInput = z.infer<typeof createApplicationSchema>;
export type UpdateApplicationInput = z.infer<typeof updateApplicationSchema>;
export type UpdateStatusInput = z.infer<typeof updateStatusSchema>;
export type ListApplicationsQuery = z.infer<
  typeof listApplicationsQuerySchema
>;
