import { z } from 'zod';
import { emptyToUndefined } from '../../lib/validation.js';

/**
 * Esquemas de entrevistas.
 *
 * `fecha` exige ISO 8601 con offset (`2026-12-05T15:00:00-06:00` o `...Z`).
 * Aceptar una fecha sin zona obligaría a adivinar en qué hora la escribió el
 * usuario; con offset, `timestamptz` guarda el instante exacto.
 */

export const MODALIDADES_ENTREVISTA = [
  'presencial',
  'videollamada',
  'telefonica',
  'otra',
] as const;

export const RESULTADOS_ENTREVISTA = ['pendiente', 'paso', 'no_paso'] as const;

export const modalidadEntrevistaSchema = z.enum(MODALIDADES_ENTREVISTA);
export const resultadoEntrevistaSchema = z.enum(RESULTADOS_ENTREVISTA);

const etapaSchema = z
  .string()
  .trim()
  .min(1, 'La etapa es obligatoria')
  .max(80, 'La etapa no puede superar 80 caracteres');

const fechaSchema = z.iso.datetime({
  offset: true,
  message: 'La fecha debe ser ISO 8601 con zona horaria',
});

const entrevistadorSchema = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .trim()
    .max(120, 'El entrevistador no puede superar 120 caracteres')
    .nullish(),
);

const notasSchema = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .trim()
    .max(2000, 'Las notas no pueden superar 2000 caracteres')
    .nullish(),
);

const camposBase = {
  etapa: etapaSchema,
  fecha: fechaSchema,
  modalidad: modalidadEntrevistaSchema.nullish(),
  entrevistador: entrevistadorSchema,
  notas: notasSchema,
};

/**
 * Cuerpo de alta de entrevista: `etapa` y `fecha` obligatorias.
 * `resultado` nace en `'pendiente'` si no se indica.
 */
export const createInterviewSchema = z.strictObject({
  ...camposBase,
  resultado: resultadoEntrevistaSchema.default('pendiente'),
});

/**
 * Cuerpo de edición: mismos campos, todos opcionales, con al menos uno
 * presente (mismo criterio que el PATCH de contactos y postulaciones).
 */
export const updateInterviewSchema = z
  .strictObject({
    ...camposBase,
    resultado: resultadoEntrevistaSchema,
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Envía al menos un campo para actualizar',
  });

/** `:id` de la postulación. */
export const applicationParamsSchema = z.object({
  id: z.uuid('El id debe ser un UUID'),
});

/** `:id` de la postulación y `:interviewId` de la entrevista. */
export const interviewParamsSchema = z.object({
  id: z.uuid('El id debe ser un UUID'),
  interviewId: z.uuid('El interviewId debe ser un UUID'),
});

export type CreateInterviewInput = z.infer<typeof createInterviewSchema>;
export type UpdateInterviewInput = z.infer<typeof updateInterviewSchema>;
