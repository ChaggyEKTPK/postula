import { describe, expect, it } from 'vitest';
import {
  buildDocumentTemplate,
} from '../../src/modules/documents/service.js';
import type { TemplateData } from '../../src/modules/documents/service.js';

/**
 * Tests unitarios de las plantillas deterministas de documentos.
 *
 * La generación es pura: mismos datos, mismo texto, sin IA de por medio.
 */

const DATOS: TemplateData = {
  empresa: 'Acme',
  puesto: 'Backend Developer',
  url: 'https://acme.example/jobs/1',
  modalidad: 'remoto',
  ubicacion: 'CDMX',
  salario_min: 40000,
  salario_max: 60000,
  moneda: 'MXN',
  notas: 'Envié CV y carta.',
};

describe('buildDocumentTemplate', () => {
  it('el CV incluye los datos de la postulación y marcadores personales', () => {
    const cv = buildDocumentTemplate('cv', DATOS);

    expect(cv).toContain('Backend Developer');
    expect(cv).toContain('Acme');
    expect(cv).toContain('CDMX');
    expect(cv).toContain('remoto');
    expect(cv).toContain('40000 – 60000 MXN');
    expect(cv).toContain('Envié CV y carta.');
    expect(cv).toContain('[Completa:');
  });

  it('la carta usa la descripción de la vacante y firma con el nombre', () => {
    const carta = buildDocumentTemplate(
      'carta',
      DATOS,
      'Buscamos backend con Node y PostgreSQL.',
      'Ada Lovelace',
    );

    expect(carta).toContain('Estimado equipo de Acme:');
    expect(carta).toContain('postularme al puesto de Backend Developer');
    expect(carta).toContain('Buscamos backend con Node y PostgreSQL.');
    expect(carta.endsWith('Ada Lovelace\n')).toBe(true);
  });

  it('la carta sin nombre conocido deja el marcador de firma', () => {
    const carta = buildDocumentTemplate('carta', DATOS);

    expect(carta).toContain('[Tu nombre]');
  });

  it('sin salario cargado la plantilla dice «a convenir»', () => {
    const cv = buildDocumentTemplate('cv', {
      ...DATOS,
      salario_min: null,
      salario_max: null,
    });

    expect(cv).toContain('Salario: a convenir');
  });

  it('el tipo «otro» empieza en blanco', () => {
    expect(buildDocumentTemplate('otro', DATOS)).toBe('');
  });
});
