import { z } from 'zod';
import { emptyToUndefined, httpUrlSchema } from '../../lib/validation.js';

/**
 * Esquemas de contactos.
 *
 * Un contacto siempre cuelga de una postulación. El `application_id` no viaja
 * en el body: sale de la ruta y el servicio comprueba que la postulación
 * pertenezca al usuario autenticado.
 */

const nombreSchema = z
  .string()
  .trim()
  .min(1, 'El nombre es obligatorio')
  .max(120, 'El nombre no puede superar 120 caracteres');

const rolSchema = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .trim()
    .max(80, 'El rol no puede superar 80 caracteres')
    .nullish(),
);

const emailSchema = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .trim()
    .max(254, 'El email es demasiado largo')
    .pipe(z.email('Email inválido'))
    .nullish(),
);

/** Solo se aceptan http/https; igual que la URL de una postulación. */
const linkedinSchema = httpUrlSchema(2048, 'nullish');

const notasSchema = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .trim()
    .max(2000, 'Las notas no pueden superar 2000 caracteres')
    .nullish(),
);

const camposBase = {
  nombre: nombreSchema,
  rol: rolSchema,
  email: emailSchema,
  linkedin: linkedinSchema,
  notas: notasSchema,
};

/** Cuerpo de alta de contacto: `nombre` obligatorio, el resto opcional. */
export const createContactSchema = z.strictObject(camposBase);

/**
 * Cuerpo de edición: mismos campos, todos opcionales.
 * El `refine` final exige al menos un campo presente para no aceptar
 * parches vacíos.
 */
export const updateContactSchema = z
  .strictObject(camposBase)
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Envía al menos un campo para actualizar',
  });

/** `:id` de la postulación. */
export const applicationParamsSchema = z.object({
  id: z.uuid('El id debe ser un UUID'),
});

/** `:id` de la postulación y `:contactId` del contacto. */
export const contactParamsSchema = z.object({
  id: z.uuid('El id debe ser un UUID'),
  contactId: z.uuid('El contactId debe ser un UUID'),
});

export type CreateContactInput = z.infer<typeof createContactSchema>;
export type UpdateContactInput = z.infer<typeof updateContactSchema>;
