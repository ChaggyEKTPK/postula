import { z } from 'zod';
import { emptyToUndefined } from '../../lib/validation.js';

/**
 * Esquemas de documentos de la postulación asistida.
 *
 * Un documento siempre cuelga de una postulación. Al crear, el cliente pide
 * un `tipo` y el servidor genera el contenido con una plantilla
 * determinista desde los datos ya guardados; puede enviar `contenido` para
 * pisar la plantilla con su propio texto. `tipo` no se edita después
 * (igual que `estado` en postulaciones): para otro tipo se crea otro
 * documento.
 */

export const DOCUMENT_TIPOS = ['cv', 'carta', 'otro'] as const;

export type DocumentTipo = (typeof DOCUMENT_TIPOS)[number];

/** Tipo de documento: `cv`, `carta` u `otro`. */
const tipoSchema = z.enum(DOCUMENT_TIPOS);

const tituloSchema = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .trim()
    .min(1, 'El título es obligatorio')
    .max(200, 'El título no puede superar 200 caracteres')
    .optional(),
);

const contenidoSchema = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .max(20000, 'El contenido no puede superar 20000 caracteres')
    .optional(),
);

/**
 * Alta de documento.
 *
 * Sin `titulo`, el servidor lo deriva del tipo y la postulación
 * («CV — Backend Developer»). Sin `contenido`, genera la plantilla.
 */
export const createDocumentSchema = z.strictObject({
  tipo: tipoSchema.default('otro'),
  titulo: tituloSchema,
  contenido: contenidoSchema,
});

/** Edición: título y/o contenido; el tipo no cambia. */
export const updateDocumentSchema = z
  .strictObject({
    titulo: tituloSchema,
    contenido: contenidoSchema,
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Envía al menos un campo para actualizar',
  });

/** `:id` de la postulación. */
export const applicationParamsSchema = z.object({
  id: z.uuid('El id debe ser un UUID'),
});

/** `:id` de la postulación y `:documentId` del documento. */
export const documentParamsSchema = z.object({
  id: z.uuid('El id debe ser un UUID'),
  documentId: z.uuid('El documentId debe ser un UUID'),
});

/** `:id`, `:documentId` y `:versionId` (snapshot a restaurar). */
export const documentVersionParamsSchema = z.object({
  id: z.uuid('El id debe ser un UUID'),
  documentId: z.uuid('El documentId debe ser un UUID'),
  versionId: z.uuid('El versionId debe ser un UUID'),
});

export type CreateDocumentInput = z.infer<typeof createDocumentSchema>;
export type UpdateDocumentInput = z.infer<typeof updateDocumentSchema>;
