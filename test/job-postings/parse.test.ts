import { describe, expect, it } from 'vitest';
import {
  isPrivateAddress,
  normalizeUrl,
} from '../../src/modules/job-postings/fetch.js';
import { parseJobPosting } from '../../src/modules/job-postings/parse.js';

/**
 * Tests unitarios del importador: parseo puro y guardas anti-SSRF.
 *
 * La descarga HTTP se prueba en `import.test.ts` con `fetch` stubbeado;
 * aquí solo se fijan las funciones puras.
 */

const JOB_LD = {
  '@context': 'https://schema.org',
  '@type': 'JobPosting',
  title: 'Backend Developer',
  hiringOrganization: { '@type': 'Organization', name: 'Acme SA' },
  jobLocation: {
    '@type': 'Place',
    address: {
      '@type': 'PostalAddress',
      addressLocality: 'CDMX',
      addressCountry: 'MX',
    },
  },
  jobLocationType: 'TELECOMMUTE',
  employmentType: 'FULL_TIME',
  description: '<p>Buscamos <b>backend</b> con Node.</p>',
  baseSalary: {
    '@type': 'MonetaryAmount',
    currency: 'MXN',
    value: { '@type': 'QuantitativeValue', minValue: 40000, maxValue: 60000 },
  },
  datePosted: '2026-12-01',
};

function htmlWithLdJson(data: unknown): string {
  return [
    '<html><head><title>Portal de empleo</title>',
    `<script type="application/ld+json">${JSON.stringify(data)}</script>`,
    '</head><body></body></html>',
  ].join('');
}

describe('parseJobPosting', () => {
  it('extrae una vacante JSON-LD completa', () => {
    const parsed = parseJobPosting(htmlWithLdJson(JOB_LD));

    expect(parsed).not.toBeNull();
    expect(parsed!.title).toBe('Backend Developer');
    expect(parsed!.company).toBe('Acme SA');
    expect(parsed!.location).toBe('CDMX, MX');
    expect(parsed!.modality).toBe('remoto');
    expect(parsed!.employmentType).toBe('FULL_TIME');
    expect(parsed!.salaryMin).toBe(40000);
    expect(parsed!.salaryMax).toBe(60000);
    expect(parsed!.currency).toBe('MXN');
    expect(parsed!.description).toContain('Buscamos backend con Node.');
    expect(parsed!.origin).toBe('json-ld');
    expect(parsed!.postedAt?.toISOString().startsWith('2026-12-01')).toBe(true);
  });

  it('encuentra el JobPosting dentro de un @graph', () => {
    const parsed = parseJobPosting(
      htmlWithLdJson({ '@context': 'https://schema.org', '@graph': [JOB_LD] }),
    );

    expect(parsed?.title).toBe('Backend Developer');
    expect(parsed?.origin).toBe('json-ld');
  });

  it('cae a OpenGraph cuando no hay JSON-LD', () => {
    const html = [
      '<html><head>',
      '<meta property="og:title" content="Diseñadora UX">',
      '<meta property="og:description" content="Portafolio requerido">',
      '<meta property="og:site_name" content="Estudio Norte">',
      '</head><body></body></html>',
    ].join('');

    const parsed = parseJobPosting(html);

    expect(parsed?.title).toBe('Diseñadora UX');
    expect(parsed?.company).toBe('Estudio Norte');
    expect(parsed?.description).toBe('Portafolio requerido');
    expect(parsed?.origin).toBe('open-graph');
  });

  it('decodifica entidades HTML en el título', () => {
    const html =
      '<html><head><meta property="og:title" content="Ana &amp; Co"></head></html>';

    expect(parseJobPosting(html)?.title).toBe('Ana & Co');
  });

  it('un <title> suelto sin og:title no cuenta como vacante', () => {
    const html =
      '<html><head><title>Example Domain</title></head><body>Portada</body></html>';

    expect(parseJobPosting(html)).toBeNull();
  });

  it('devuelve null si no hay título por ninguna vía', () => {
    expect(
      parseJobPosting('<html><head></head><body>Sin vacante</body></html>'),
    ).toBeNull();
  });
});

describe('isPrivateAddress', () => {
  it('bloquea rangos privados, loopback y link-local IPv4', () => {
    for (const ip of [
      '10.0.0.1',
      '172.16.0.5',
      '192.168.1.1',
      '127.0.0.1',
      '169.254.169.254',
      '0.0.0.0',
    ]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
  });

  it('permite direcciones IPv4 públicas', () => {
    expect(isPrivateAddress('8.8.8.8')).toBe(false);
    expect(isPrivateAddress('93.184.216.1')).toBe(false);
  });

  it('bloquea rangos IPv6 no públicos, incluidos los mapeados IPv4', () => {
    for (const ip of ['::1', 'fe80::1', 'fd00::1', '::ffff:10.0.0.1']) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }

    expect(isPrivateAddress('2606:4700:4700::1111')).toBe(false);
    expect(isPrivateAddress('::ffff:808:808')).toBe(false);
  });
});

describe('normalizeUrl', () => {
  it('elimina el fragmento conservando el resto', () => {
    expect(normalizeUrl('https://93.184.216.1/vacante#apply')).toBe(
      'https://93.184.216.1/vacante',
    );
  });

  it('rechaza credenciales embebidas y esquemas no http', () => {
    expect(() => normalizeUrl('https://user:pass@93.184.216.1/x')).toThrow();
    expect(() => normalizeUrl('ftp://93.184.216.1/x')).toThrow();
    expect(() => normalizeUrl('no es una url')).toThrow();
  });
});
