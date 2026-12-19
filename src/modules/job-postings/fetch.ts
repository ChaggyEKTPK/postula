import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import {
  BadGatewayError,
  BadRequestError,
  UnprocessableError,
} from '../../lib/errors.js';

/**
 * Descarga segura de páginas públicas para importar vacantes.
 *
 * La URL la escribe el cliente, así que sin guardas esto sería un SSRF: la API
 * podría usarse para golpear hosts internos (metadatos de nube, routers,
 * servicios locales). Las defensas, en orden:
 *
 * 1. Solo `http`/`https` y sin credenciales embebidas (`usuario:pass@host`).
 * 2. El host debe resolver a direcciones públicas: se consultan todas las IP
 *    del DNS y basta una privada/loopback/link-local para rechazar. Los
 *    literales IP se comprueban sin DNS.
 * 3. Los redirects se siguen a mano (máx. 3) revalidando cada destino, para
 *    que un sitio público no pueda redirigir a la red interna.
 * 4. Timeout de 8 s y tope de 512 KB leídos en streaming: una página enorme
 *    no puede llenar la memoria del proceso.
 *
 * Limitación conocida: entre la comprobación DNS y el `fetch` hay una ventana
 * mínima de rebinding. Es el compromiso habitual sin un cliente HTTP con IP
 * fijada; para el alcance de este proyecto el riesgo residual es bajo.
 */

/** Máximo de redirects seguidos antes de rendirse. */
const MAX_REDIRECTS = 3;

/** Tiempo máximo de descarga completa. */
const TIMEOUT_MS = 8_000;

/** Tope de bytes del HTML descargado. */
const MAX_BYTES = 512 * 1024;

/** User-Agent honesto: que el sitio pueda identificar al importador. */
const USER_AGENT = 'Postula/1.4 (+importador de vacantes)';

/** Rangos IPv4 no públicos: privados, loopback, link-local y reservados. */
function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map((part) => Number(part));

  if (parts.length !== 4 || parts.some((part) => Number.isNaN(part))) {
    return true;
  }

  const [a, b] = parts;

  return (
    a === 0 || // «esta red» (0.0.0.0/8)
    a === 10 || // privada (10.0.0.0/8)
    a === 127 || // loopback (127.0.0.0/8)
    (a === 100 && b >= 64 && b <= 127) || // CGNAT (100.64.0.0/10)
    (a === 169 && b === 254) || // link-local (169.254.0.0/16), incluye metadatos
    (a === 172 && b >= 16 && b <= 31) || // privada (172.16.0.0/12)
    (a === 192 && b === 0) || // 192.0.0.0/24 y TEST-NET-1 (192.0.2.0/24)
    (a === 192 && b === 168) || // privada (192.168.0.0/16)
    (a === 198 && (b === 18 || b === 19)) || // benchmarking (198.18.0.0/15)
    (a === 198 && b === 51) || // TEST-NET-2 (198.51.100.0/24)
    (a === 203 && b === 0) || // TEST-NET-3 (203.0.113.0/24)
    a >= 224 // multicast y reservado/futuro (224.0.0.0/4 en adelante)
  );
}

/** Reconstruye la IPv4 embebida en dos hextetos IPv6 (bits 32-63). */
function ipv4FromHextets(highHex: string, lowHex: string): string {
  const high = Number.parseInt(highHex || '0', 16);
  const low = Number.parseInt(lowHex || '0', 16);

  return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');
}

/** Rangos IPv6 no públicos: loopback, link-local, únicas locales y reservados. */
function isPrivateIpv6(ip: string): boolean {
  const address = ip.toLowerCase();

  if (address === '::1' || address === '::') {
    return true;
  }

  // IPv4-mapped (`::ffff:a.b.c.d` o `::ffff:axxx:bxxx`): manda la IPv4.
  const mappedDots = /::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(address);

  if (mappedDots) {
    return isPrivateIpv4(mappedDots[1]!);
  }

  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(address);

  if (mappedHex) {
    const high = Number.parseInt(mappedHex[1]!, 16);
    const low = Number.parseInt(mappedHex[2]!, 16);
    const ipv4 = [
      high >> 8,
      high & 0xff,
      low >> 8,
      low & 0xff,
    ].join('.');

    return isPrivateIpv4(ipv4);
  }

  // IPv4-compatible (`::a.b.c.d`): manda la IPv4 embebida, como en mapped.
  const compatible = /^::(\d+\.\d+\.\d+\.\d+)$/.exec(address);

  if (compatible) {
    return isPrivateIpv4(compatible[1]!);
  }

  const segments = address.split(':');
  const firstSegment = segments[0] ?? '';
  const first = Number.parseInt(firstSegment || '0', 16);

  // Teredo (2001::/32): tuneliza IPv4; se bloquea el prefijo completo
  // porque el servidor Teredo embebido puede ser interno.
  const secondSegment = segments[1] ?? '';
  const second = Number.parseInt(secondSegment || '0', 16);

  if (first === 0x2001 && second === 0) {
    return true;
  }

  // 6to4 (2002::/16): los hextetos 2-3 embeben una IPv4; si esa IPv4 es
  // privada, la dirección 6to4 apunta en la práctica a la red interna.
  if (first === 0x2002) {
    return isPrivateIpv4(ipv4FromHextets(segments[1] ?? '', segments[2] ?? ''));
  }

  return (
    (first >= 0xfe80 && first <= 0xfebf) || // link-local (fe80::/10)
    (first >= 0xfc00 && first <= 0xfdff) || // únicas locales (fc00::/7)
    first >= 0xff00 || // multicast (ff00::/8)
    address.startsWith('2001:db8:') ||
    address.startsWith('2001:0db8:') // documentación (2001:db8::/32)
  );
}

/** `true` si la dirección IP no es pública y por tanto está bloqueada. */
export function isPrivateAddress(ip: string): boolean {
  const version = isIP(ip);

  if (version === 4) {
    return isPrivateIpv4(ip);
  }

  if (version === 6) {
    return isPrivateIpv6(ip);
  }

  return true;
}

/**
 * Normaliza la URL de origen: valida esquema y credenciales y elimina el
 * fragmento (no viaja al servidor y haría distintas dos URLs iguales).
 */
export function normalizeUrl(raw: string): string {
  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    throw new BadRequestError('URL inválida');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BadRequestError('La URL debe ser http o https');
  }

  if (url.username || url.password) {
    throw new BadRequestError('La URL no puede incluir credenciales');
  }

  url.hash = '';

  return url.href;
}

/**
 * Comprueba que el host sea público antes de descargar.
 *
 * Sufijos internos (`localhost`, `.local`, `.internal`) y nombres de una sola
 * etiqueta se rechazan sin DNS. Para nombres reales se resuelven todas las
 * direcciones: si cualquiera es privada se rechaza la URL completa.
 */
async function assertPublicHost(hostname: string): Promise<void> {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new BadRequestError('La URL apunta a un host interno');
  }

  if (isIP(host)) {
    if (isPrivateAddress(host)) {
      throw new BadRequestError('La URL apunta a una dirección no pública');
    }

    return;
  }

  if (!host.includes('.')) {
    throw new BadRequestError('La URL apunta a un host interno');
  }

  let addresses: Array<{ address: string; family: number }>;

  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new BadGatewayError('No se pudo resolver el host de la URL');
  }

  if (addresses.length === 0) {
    throw new BadGatewayError('No se pudo resolver el host de la URL');
  }

  if (addresses.some((entry) => isPrivateAddress(entry.address))) {
    throw new BadRequestError('La URL apunta a una dirección no pública');
  }
}

/** Descarga el HTML público indicado y devuelve también la URL final. */
export async function fetchPublicHtml(
  startUrl: string,
): Promise<{ html: string; finalUrl: string }> {
  let current = startUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const url = new URL(normalizeUrl(current));

    await assertPublicHost(url.hostname);

    let response: Response;

    try {
      response = await fetch(url.href, {
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          'user-agent': USER_AGENT,
          accept: 'text/html,application/xhtml+xml',
        },
      });
    } catch (error) {
      const timedOut =
        error instanceof DOMException && error.name === 'TimeoutError';

      throw new BadGatewayError(
        timedOut
          ? 'La URL tardó demasiado en responder'
          : 'No se pudo descargar la URL indicada',
      );
    }

    if (
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308
    ) {
      const location = response.headers.get('location');

      if (!location) {
        throw new BadGatewayError('La URL redirigió sin destino');
      }

      if (hop === MAX_REDIRECTS) {
        throw new BadGatewayError('La URL redirige demasiadas veces');
      }

      // Un `Location` malformado del sitio importado hace lanzar a
      // `new URL` un TypeError crudo → 500; se traduce a 502 culpando
      // al origen, no al cliente que pidió la importación.
      try {
        current = new URL(location, url.href).href;
      } catch {
        throw new BadGatewayError('La URL redirigió a una dirección inválida');
      }

      continue;
    }

    if (response.status !== 200) {
      throw new BadGatewayError(`El sitio respondió ${response.status}`);
    }

    const contentType = response.headers.get('content-type') ?? '';

    if (!contentType.toLowerCase().includes('text/html')) {
      throw new UnprocessableError('La URL no entrega HTML');
    }

    if (!response.body) {
      throw new BadGatewayError('La URL respondió sin contenido');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let html = '';
    let bytes = 0;

    // El timeout de 8 s también salta DURANTE el streaming (slow-drip):
    // sin este try/catch, el rechazo de `read()` burbujaba crudo → 500.
    // Se traduce igual que el timeout de la llamada inicial: 502.
    try {
      for (;;) {
        const { done, value } = await reader.read();

        if (done) {
          break;
        }

        bytes += value.byteLength;

        if (bytes > MAX_BYTES) {
          await reader.cancel();
          throw new UnprocessableError('La página supera los 512 KB');
        }

        html += decoder.decode(value, { stream: true });
      }
    } catch (error) {
      // El exceso de tamaño ya es un error nuestro (422): no disfrazarlo.
      if (error instanceof UnprocessableError) {
        throw error;
      }

      const timedOut =
        error instanceof DOMException &&
        (error.name === 'TimeoutError' || error.name === 'AbortError');

      throw new BadGatewayError(
        timedOut
          ? 'La URL tardó demasiado en responder'
          : 'No se pudo descargar la URL indicada',
      );
    }

    html += decoder.decode();

    return { html, finalUrl: url.href };
  }

  throw new BadGatewayError('La URL redirige demasiadas veces');
}
