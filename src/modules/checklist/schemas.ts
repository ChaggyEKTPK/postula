import { z } from 'zod';

/**
 * Esquemas del checklist de la postulación asistida.
 *
 * Cada paso cuelga de una postulación: el `application_id` no viaja en el
 * body, sale de la ruta. `orden` manda en el listado (menor primero); si el
 * cliente no lo envía, el servicio lo coloca al final.
 */

const textoSchema = z
  .string()
  .trim()
  .min(1, 'El texto es obligatorio')
  .max(200, 'El texto no puede superar 200 caracteres');

const ordenSchema = z
  .number()
  .int('El orden debe ser un entero')
  .min(0, 'El orden no puede ser negativo')
  .max(100000, 'El orden es demasiado alto')
  .optional();

/** Alta de paso: `texto` obligatorio, `orden` opcional (al final). */
export const createChecklistItemSchema = z.strictObject({
  texto: textoSchema,
  orden: ordenSchema,
});

/** Edición: texto, marca y/o posición; al menos un campo. */
export const updateChecklistItemSchema = z
  .strictObject({
    texto: textoSchema.optional(),
    completado: z.boolean().optional(),
    orden: ordenSchema,
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Envía al menos un campo para actualizar',
  });

/** `:id` de la postulación. */
export const applicationParamsSchema = z.object({
  id: z.uuid('El id debe ser un UUID'),
});

/** `:id` de la postulación y `:itemId` del paso. */
export const checklistItemParamsSchema = z.object({
  id: z.uuid('El id debe ser un UUID'),
  itemId: z.uuid('El itemId debe ser un UUID'),
});

export type CreateChecklistItemInput = z.infer<
  typeof createChecklistItemSchema
>;
export type UpdateChecklistItemInput = z.infer<
  typeof updateChecklistItemSchema
>;
