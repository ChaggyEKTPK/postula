import request from 'supertest';
import { app } from '../src/app.js';

/**
 * Helpers compartidos por los tests de integración.
 *
 * Crean usuarios reales con el prefijo que indique cada archivo; el `afterAll`
 * de cada test se encarga de borrarlos. Así los casos se concentran en lo que
 * prueban y no en repetir registro y login.
 */

export const TEST_PASSWORD = 'Password123!';

/** Cabecera `Authorization` para Supertest. */
export function auth(token: string): { Authorization: string } {
  return { Authorization: `Bearer ${token}` };
}

/** Registra y hace login; devuelve el token. */
export async function crearUsuario(
  email: string,
  password = TEST_PASSWORD,
): Promise<string> {
  await request(app)
    .post('/auth/register')
    .send({ email, password, nombre: 'Test' });

  const login = await request(app)
    .post('/auth/login')
    .send({ email, password });

  return login.body.token as string;
}

/** Crea una postulación y devuelve su id. */
export async function crearPostulacion(
  token: string,
  body: Record<string, unknown> = { empresa: 'Test SA', puesto: 'Backend' },
): Promise<string> {
  const response = await request(app)
    .post('/applications')
    .set(auth(token))
    .send(body);

  return response.body.application.id as string;
}
