/**
 * Extracción de datos de vacante desde el HTML descargado.
 *
 * Estrategia de mejor esfuerzo, sin ejecutar JavaScript:
 * 1. Bloques `application/ld+json` con un nodo `JobPosting` (schema.org): es
 *    la fuente más rica (salario, tipo de empleo, fecha).
 * 2. Meta OpenGraph (`og:title`, `og:description`, `og:site_name`). El
 *    `<title>` solo respalda a un nodo JSON-LD sin título.
 *
 * Si no hay título por ninguna vía, devuelve `null` y el servicio responde
 * 422. Los portales que pintan todo con JS o bloquean bots caerán aquí: es
 * una limitación aceptada de la Fase 1, no un error inesperado.
 */

export type JobPostingModality = 'remoto' | 'hibrido' | 'presencial';

export type ParsedJobPosting = {
  title: string;
  company: string | null;
  location: string | null;
  modality: JobPostingModality | null;
  employmentType: string | null;
  description: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  currency: string | null;
  postedAt: Date | null;
  origin: 'json-ld' | 'open-graph';
};

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/**
 * Convierte un code point a su carácter; fuera del rango Unicode válido
 * devuelve el carácter de reemplazo (�) en vez de lanzar RangeError,
 * como haría `String.fromCodePoint` con valores como 1114112.
 */
function codePointToString(code: number): string {
  return code >= 0 && code <= 0x10ffff
    ? String.fromCodePoint(code)
    : '�';
}

/** Decodifica entidades HTML comunes (`&amp;`, `&#233;`, `&#xE9;`, …). */
function decodeEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]*);/g,
    (match, entity: string) => {
      if (entity.startsWith('#x')) {
        const code = Number.parseInt(entity.slice(2), 16);
        return Number.isNaN(code) ? match : codePointToString(code);
      }

      if (entity.startsWith('#')) {
        const code = Number.parseInt(entity.slice(1), 10);
        return Number.isNaN(code) ? match : codePointToString(code);
      }

      return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
    },
  );
}

/** Texto visible de un fragmento HTML: sin tags ni entidades, espacios colapsados. */
function textOfHtml(fragment: string): string {
  return decodeEntities(fragment.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

/** Limpia un texto extraído y lo recorta al máximo de su columna. */
function cleanText(value: string | null | undefined, max: number): string | null {
  if (!value) {
    return null;
  }

  const cleaned = decodeEntities(value).replace(/\s+/g, ' ').trim();

  return cleaned === '' ? null : cleaned.slice(0, max);
}

/** Vista de registro de un valor JSON desconocido. */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Texto de un campo schema.org: cadena directa o `{ name }`. */
function textField(value: unknown): string | null {
  if (typeof value === 'string') {
    return value;
  }

  const record = asRecord(value);
  const name = record?.name;

  return typeof name === 'string' ? name : null;
}

/** Busca el primer nodo `JobPosting` en la raíz, un array o un `@graph`. */
function findJobPostingNode(parsed: unknown): Record<string, unknown> | null {
  const candidates: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed !== null && typeof parsed === 'object'
      ? [parsed]
      : [];

  for (const candidate of candidates) {
    const record = asRecord(candidate);

    if (!record) {
      continue;
    }

    const type = record['@type'];
    const types = Array.isArray(type) ? type : [type];

    if (types.includes('JobPosting')) {
      return record;
    }

    const graph = record['@graph'];

    if (Array.isArray(graph)) {
      const nested = findJobPostingNode(graph);

      if (nested) {
        return nested;
      }
    }
  }

  return null;
}

/** Ubicación legible desde `jobLocation`: combina localidad, región y país. */
function locationOf(node: Record<string, unknown>): string | null {
  const raw = Array.isArray(node.jobLocation)
    ? node.jobLocation[0]
    : node.jobLocation;

  if (typeof raw === 'string') {
    return cleanText(raw, 200);
  }

  const record = asRecord(raw);
  const address = asRecord(record?.address) ?? record;

  if (!address) {
    return null;
  }

  const parts = ['addressLocality', 'addressRegion', 'addressCountry']
    .map((key) => textField(address[key]))
    .filter((part): part is string => part !== null && part.trim() !== '');

  return parts.length > 0 ? cleanText(parts.join(', '), 200) : null;
}

/** Modalidad derivada de `jobLocationType` o de palabras clave del anuncio. */
function modalityOf(
  node: Record<string, unknown> | null,
  fallbackText: string,
): JobPostingModality | null {
  const locationType =
    typeof node?.jobLocationType === 'string'
      ? node.jobLocationType.toUpperCase()
      : '';

  if (locationType.includes('TELECOMMUTE')) {
    return 'remoto';
  }

  const haystack = `${fallbackText} ${textField(node?.employmentType) ?? ''}`.toLowerCase();

  if (/remoto|remote|teletrabaj|home\s?office/.test(haystack)) {
    return 'remoto';
  }

  if (/h[ií]brid|hybrid/.test(haystack)) {
    return 'hibrido';
  }

  if (/presencial|on-?site|in[- ]office/.test(haystack)) {
    return 'presencial';
  }

  return null;
}

/** Salario de `baseSalary`: acepta valor único o rango min/max numéricos. */
function salaryOf(node: Record<string, unknown>): {
  salaryMin: number | null;
  salaryMax: number | null;
  currency: string | null;
} {
  const none = { salaryMin: null, salaryMax: null, currency: null };
  const base = asRecord(node.baseSalary);

  if (!base) {
    return none;
  }

  const rawValue = base.value;
  const value = asRecord(rawValue);
  const numberFrom = (candidate: unknown): number | null => {
    const numeric =
      typeof candidate === 'number'
        ? candidate
        : typeof candidate === 'string'
          ? Number(candidate)
          : Number.NaN;

    return Number.isFinite(numeric) && numeric > 0
      ? Math.round(numeric)
      : null;
  };

  let salaryMin: number | null = null;
  let salaryMax: number | null = null;

  if (value) {
    salaryMin = numberFrom(value.minValue) ?? numberFrom(value.value);
    salaryMax = numberFrom(value.maxValue) ?? salaryMin;
  } else {
    salaryMin = numberFrom(rawValue);
    salaryMax = salaryMin;
  }

  // Las columnas de salario son `integer` (int32): un JSON-LD con un
  // valor mayor (p. ej. 99999999999) haría tronar el INSERT con SQLSTATE
  // 22003 → 500. Se descarta el salario completo si el mínimo no cabe, o
  // solo el máximo si era el único fuera de rango (null = desconocido).
  const MAX_INT32 = 2_147_483_647;

  if (salaryMin !== null && salaryMin > MAX_INT32) {
    salaryMin = null;
    salaryMax = null;
  } else if (salaryMax !== null && salaryMax > MAX_INT32) {
    salaryMax = null;
  }

  if (salaryMin !== null && salaryMax !== null && salaryMax < salaryMin) {
    salaryMax = null;
  }

  const currencyRaw = textField(base.currency);

  return {
    salaryMin,
    salaryMax,
    currency:
      currencyRaw && /^[A-Za-z]{3}$/.test(currencyRaw.trim())
        ? currencyRaw.trim().toUpperCase()
        : null,
  };
}

/** Valor de un atributo dentro de una etiqueta ya aislada. */
function attributeOf(tag: string, name: string): string | null {
  const match = new RegExp(
    `\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    'i',
  ).exec(tag);

  return match ? (match[1] ?? match[2] ?? match[3] ?? null) : null;
}

/** Contenido de una meta `property`/`name` de OpenGraph, si existe. */
function metaContent(html: string, key: string): string | null {
  const tags = html.match(/<meta\s[^>]*>/gi) ?? [];

  for (const tag of tags) {
    const property = attributeOf(tag, 'property')?.toLowerCase();
    const name = attributeOf(tag, 'name')?.toLowerCase();

    if (property === key || name === key) {
      return attributeOf(tag, 'content');
    }
  }

  return null;
}

/** Primer `<title>` del documento, ya como texto visible. */
function titleTagOf(html: string): string | null {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);

  if (!match) {
    return null;
  }

  const title = textOfHtml(match[1]!);

  return title === '' ? null : title.slice(0, 300);
}

/** Fecha de publicación válida o `null` si el dato no se puede interpretar. */
function postedAtOf(node: Record<string, unknown>): Date | null {
  const raw = textField(node.datePosted);

  if (!raw) {
    return null;
  }

  const date = new Date(raw);

  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Extrae la vacante de una página HTML.
 *
 * Devuelve `null` cuando no hay título por ninguna vía: sin título el
 * borrador no serviría ni para listarlo.
 */
export function parseJobPosting(html: string): ParsedJobPosting | null {
  let node: Record<string, unknown> | null = null;

  const scriptPattern =
    /<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;

  while ((match = scriptPattern.exec(html)) !== null) {
    try {
      node = findJobPostingNode(JSON.parse(match[1]!));
    } catch {
      node = null;
    }

    if (node) {
      break;
    }
  }

  const ogTitle = cleanText(metaContent(html, 'og:title'), 300);
  const tagTitle = titleTagOf(html);

  if (node) {
    const title =
      cleanText(textField(node.title), 300) ?? ogTitle ?? tagTitle;

    if (!title) {
      return null;
    }

    const salary = salaryOf(node);
    const descriptionText = textField(node.description);
    const description = descriptionText
      ? cleanText(textOfHtml(descriptionText), 5000)
      : cleanText(metaContent(html, 'og:description'), 5000);
    const location = locationOf(node);
    const employmentType = Array.isArray(node.employmentType)
      ? cleanText(textField(node.employmentType[0]), 80)
      : cleanText(textField(node.employmentType), 80);

    return {
      title,
      company: cleanText(textField(node.hiringOrganization), 200),
      location,
      modality: modalityOf(node, `${location ?? ''} ${description ?? ''}`),
      employmentType,
      description,
      ...salary,
      postedAt: postedAtOf(node),
      origin: 'json-ld',
    };
  }

  // Sin JSON-LD se exige `og:title`: un `<title>` suelto lo tiene cualquier
  // portada y crearía borradores basura. El `<title>` solo respalda al
  // nodo JSON-LD que trajera título vacío.
  const title = ogTitle;

  if (!title) {
    return null;
  }

  const description = cleanText(metaContent(html, 'og:description'), 5000);

  return {
    title,
    company: cleanText(metaContent(html, 'og:site_name'), 200),
    location: null,
    modality: modalityOf(null, description ?? ''),
    employmentType: null,
    description,
    salaryMin: null,
    salaryMax: null,
    currency: null,
    postedAt: null,
    origin: 'open-graph',
  };
}
