import { z } from 'zod';
import { emptyToUndefined, httpUrlSchema } from '../../lib/validation.js';

/**
 * Esquema del perfil profesional (`PUT /me/profile`).
 *
 * Contrato de edición parcial sobre PUT: el campo omitido (o enviado
 * como "" vía `emptyToUndefined`) se conserva; solo el `null` explícito
 * borra. Los topes de caracteres espejan los de las plantillas que los
 * consumen, para que un CV generado nunca nazca truncado por la mitad.
 */

function textField(max: number, message: string) {
  return z.preprocess(
    emptyToUndefined,
    z.string().trim().max(max, message).nullish(),
  );
}

/** Cuerpo del PUT: todos los campos son opcionales, pero debe venir al menos uno. */
export const putProfileSchema = z
  .strictObject({
    titulo: textField(120, 'El título no puede superar 120 caracteres'),
    resumen: textField(2000, 'El resumen no puede superar 2000 caracteres'),
    experiencia: textField(5000, 'La experiencia no puede superar 5000 caracteres'),
    habilidades: textField(2000, 'Las habilidades no pueden superar 2000 caracteres'),
    formacion: textField(2000, 'La formación no puede superar 2000 caracteres'),
    ubicacion: textField(200, 'La ubicación no puede superar 200 caracteres'),
    telefono: textField(30, 'El teléfono no puede superar 30 caracteres'),
    enlace_portafolio: httpUrlSchema(2048, 'nullish'),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Envía al menos un campo para actualizar',
  });

export type PutProfileInput = z.infer<typeof putProfileSchema>;
