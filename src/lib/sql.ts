/**
 * Construye la parte `SET` de un `UPDATE` dinámico.
 *
 * La lista de columnas es una allowlist explícita: aunque Zod ya rechaza
 * claves desconocidas, el SQL nunca debe interpolar nombres que vengan del
 * cliente. Los valores siguen viajando como parámetros.
 *
 * `firstParamIndex` es el número que tendrá el primer valor nuevo (por ejemplo,
 * 3 si la consulta ya usa `$1` y `$2`).
 */
export function buildUpdateSet(
  input: Record<string, unknown>,
  allowedColumns: readonly string[],
  firstParamIndex: number,
): { assignments: string[]; values: unknown[] } {
  const assignments: string[] = [];
  const values: unknown[] = [];

  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) {
      continue;
    }

    if (!allowedColumns.includes(key)) {
      // Solo puede pasar por un fallo de programación: el esquema y la
      // allowlist deben coincidir.
      throw new Error(`Columna no permitida en la actualización: ${key}`);
    }

    values.push(value);
    assignments.push(`${key} = $${firstParamIndex + values.length - 1}`);
  }

  return { assignments, values };
}
