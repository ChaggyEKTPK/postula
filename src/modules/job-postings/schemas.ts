import { z } from 'zod';

/**
 * Esquemas de vacantes importadas (post-v1, Fase 1).
 *
 * El cliente solo envía la URL pública de la vacante. Todo lo demás lo
 * extrae el servidor: por eso el alta es un objeto estricto de un campo y
 * no existe PATCH en esta fase (un borrador se corrige convirtiéndolo en
 * postulación en la Fase 2, no editándolo a mano aquí).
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

export type ImportJobPostingInput = z.infer<typeof importJobPostingSchema>;
