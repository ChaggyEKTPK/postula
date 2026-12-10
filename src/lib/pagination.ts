import { z } from 'zod';
import { BadRequestError } from './errors.js';

/**
 * Paginación keyset compartida.
 *
 * El cursor es opaco para el cliente: base64url de `{ c, i }`, donde `c` es el
 * valor de la columna de orden y `i` el id de la última fila. Se pide una fila
 * de más para saber si hay página siguiente sin ejecutar un `COUNT`.
 */

export const paginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(500).optional(),
});

export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

/**
 * Serializa el valor de orden y el id de la última fila de una página en el
 * cursor opaco que viaja en `nextCursor` y vuelve como `?cursor=`
 * (base64url de JSON, ver la cabecera del módulo).
 */
export function encodeCursor(value: Date | string, id: string): string {
  const sortValue = value instanceof Date ? value.toISOString() : String(value);

  return Buffer.from(
    JSON.stringify({ c: sortValue, i: id }),
  ).toString('base64url');
}

/**
 * Decodifica y valida un cursor opaco; cualquier formato raro responde 400.
 *
 * `idKind` distingue los cursores cuyo desempate es un UUID (postulaciones,
 * contactos, entrevistas) de los de id `bigint` (eventos, serializados como
 * cadena numérica). La fecha debe ser un ISO 8601 válido y el id debe tener
 * la forma esperada para su tipo.
 */
export function decodeCursor(
  raw: string,
  idKind: 'uuid' | 'bigint' = 'uuid',
): { value: string; id: string } {
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(raw, 'base64url').toString('utf8'),
    );

    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error('cursor');
    }

    const { c, i } = parsed as Record<string, unknown>;

    if (typeof c !== 'string' || !z.iso.datetime().safeParse(c).success) {
      throw new Error('cursor');
    }

    const validId =
      typeof i === 'string' &&
      (idKind === 'uuid'
        ? z.uuid().safeParse(i).success
        : /^[1-9]\d*$/.test(i));

    if (!validId) {
      throw new Error('cursor');
    }

    return { value: c, id: i };
  } catch {
    throw new BadRequestError('El cursor no es válido');
  }
}
