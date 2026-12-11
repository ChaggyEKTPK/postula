import { z } from 'zod';
import { modalidadSchema } from '../applications/schemas.js';
import { fechaCalendarioSchema } from '../../lib/validation.js';

/**
 * Esquemas de vacantes importadas (post-v1, Fase 1).
 *
 * El cliente solo envía la URL pública de la vacante. Todo lo demás lo
 * extrae el servidor: por eso el alta es un objeto estricto de un campo y
 * no existe PATCH en esta fase (un borrador se corrige convirtiéndolo en
 * postulación, no editándolo a mano aquí).
 */

/** URL de destino: obligatoria, http/https y sin credenciales. */
const urlSchema = z
  .string()
  .trim()
  .min(1, 'La URL es obligatoria')
  .max(2048, 'La URL es demasiado larga')
  .refine(
    (value) => {
      try {
        const url = new URL(value);
        return (
          (url.protocol === 'http:' || url.protocol === 'https:') &&
          !url.username &&
          !url.password
        );
      } catch {
        return false;
      }
    },
    'URL inválida',
  );

/** Cuerpo de `POST /job-postings/import-url`. */
export const importJobPostingSchema = z.strictObject({
  url: urlSchema,
});

/** `:id` de la vacante importada. */
export const jobPostingParamsSchema = z.object({
  id: z.uuid('El id debe ser un UUID'),
});

/**
 * Filtros y paginación del listado de borradores.
 *
 * Mismos nombres que en `GET /applications` para que el cliente aprenda una
 * sola convención: `q` busca en título/empresa/descripción, `desde`/`hasta`
 * acotan la fecha de importación.
 */
export const listJobPostingsQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  empresa: z.string().trim().max(200).optional(),
  modalidad: modalidadSchema.optional(),
  ubicacion: z.string().trim().max(200).optional(),
  desde: fechaCalendarioSchema.optional(),
  hasta: fechaCalendarioSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(500).optional(),
});

export type ImportJobPostingInput = z.infer<typeof importJobPostingSchema>;
export type ListJobPostingsQuery = z.infer<typeof listJobPostingsQuerySchema>;
