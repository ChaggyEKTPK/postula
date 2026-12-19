import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { pool } from '../../src/db/pool.js';

/**
 * Tests de integración de las rutas de auth.
 *
 * Usan la base configurada en DATABASE_URL (PostgreSQL local o el servicio de
 * CI). Todos los correos empiezan por `test-auth-` para poder limpiarlos sin
 * tocar datos reales.
 */

const PREFIJO = 'test-auth-';
const email = `${PREFIJO}${Date.now()}@example.com`;
const password = 'Password123!';

let token = '';
let userId = '';

afterAll(async () => {
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`${PREFIJO}%`]);
  await pool.end();
});

describe('POST /auth/register', () => {
  it('crea el usuario y no expone el hash', async () => {
    const response = await request(app)
      .post('/auth/register')
      .send({ email, password, nombre: 'Test' });

    expect(response.status).toBe(201);
    expect(response.body.user.email).toBe(email);
    expect(response.body.user).not.toHaveProperty('password_hash');

    userId = response.body.user.id;
  });

  it('responde 409 si el correo ya existe, sin distinguir mayúsculas', async () => {
    const response = await request(app)
      .post('/auth/register')
      .send({ email: email.toUpperCase(), password, nombre: 'Test' });

    expect(response.status).toBe(409);
    expect(response.body.error).toBe('El correo ya está registrado');
  });

  it('responde 400 con datos inválidos', async () => {
    const response = await request(app)
      .post('/auth/register')
      .send({ email: 'no-es-correo', password: 'corta', nombre: '' });

    expect(response.status).toBe(400);
    expect(response.body.details).toBeDefined();
  });
});

describe('POST /auth/login', () => {
  it('devuelve token y usuario con credenciales correctas', async () => {
    const response = await request(app)
      .post('/auth/login')
      .send({ email, password });

    expect(response.status).toBe(200);
    expect(response.body.user.email).toBe(email);
    expect(typeof response.body.token).toBe('string');
    expect(response.body.user).not.toHaveProperty('password_hash');

    token = response.body.token;
  });

  it('responde 401 con contraseña incorrecta', async () => {
    const response = await request(app)
      .post('/auth/login')
      .send({ email, password: 'Incorrecta123!' });

    expect(response.status).toBe(401);
    expect(response.body.error).toBe('Credenciales inválidas');
  });

  it('responde el mismo 401 si el correo no existe', async () => {
    const response = await request(app)
      .post('/auth/login')
      .send({ email: `${PREFIJO}nadie@example.com`, password });

    expect(response.status).toBe(401);
    expect(response.body.error).toBe('Credenciales inválidas');
  });
});

describe('GET /me', () => {
  it('devuelve el perfil con un token válido', async () => {
    const response = await request(app)
      .get('/me')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.user.email).toBe(email);
  });

  it('responde 401 sin token', async () => {
    const response = await request(app).get('/me');

    expect(response.status).toBe(401);
  });
});

describe('POST /me/password', () => {
  it('cambia la contraseña solo con la actual correcta, y no en cuentas demo', async () => {
    const correo = `${PREFIJO}pwd-${Date.now()}@example.com`;

    await request(app)
      .post('/auth/register')
      .send({ email: correo, password: 'Vieja123!', nombre: 'Test' });

    const login = await request(app)
      .post('/auth/login')
      .send({ email: correo, password: 'Vieja123!' });
    const tokenPropio = login.body.token as string;
    const headers = { Authorization: `Bearer ${tokenPropio}` };

    const incorrecta = await request(app)
      .post('/me/password')
      .set(headers)
      .send({ password_actual: 'NoEsEsta123!', password_nueva: 'Nueva123!' });

    expect(incorrecta.status).toBe(401);

    const debil = await request(app)
      .post('/me/password')
      .set(headers)
      .send({ password_actual: 'Vieja123!', password_nueva: 'corta' });

    expect(debil.status).toBe(400);

    const cambiada = await request(app)
      .post('/me/password')
      .set(headers)
      .send({ password_actual: 'Vieja123!', password_nueva: 'Nueva123!' });

    expect(cambiada.status).toBe(204);

    const conVieja = await request(app)
      .post('/auth/login')
      .send({ email: correo, password: 'Vieja123!' });

    expect(conVieja.status).toBe(401);

    const conNueva = await request(app)
      .post('/auth/login')
      .send({ email: correo, password: 'Nueva123!' });

    expect(conNueva.status).toBe(200);

    // Las cuentas demo no cambian la contraseña por API (403), igual que
    // no se eliminan: la rota el dueño al recrear la cuenta de entrevista.
    const correoDemo = `${PREFIJO}pwd-demo-${Date.now()}@demo.postula.local`;

    await request(app)
      .post('/auth/register')
      .send({ email: correoDemo, password: 'Demo1234!', nombre: 'Demo' });

    const loginDemo = await request(app)
      .post('/auth/login')
      .send({ email: correoDemo, password: 'Demo1234!' });

    const prohibido = await request(app)
      .post('/me/password')
      .set('Authorization', `Bearer ${loginDemo.body.token as string}`)
      .send({ password_actual: 'Demo1234!', password_nueva: 'Nueva123!' });

    expect(prohibido.status).toBe(403);
  });
});

describe('DELETE /me', () => {
  it('responde 401 sin token', async () => {
    const response = await request(app).delete('/me');

    expect(response.status).toBe(401);
  });

  it('elimina la cuenta y sus datos en cascada', async () => {
    // Datos dependientes: las claves foráneas deben borrarlos con el usuario.
    const created = await request(app)
      .post('/applications')
      .set('Authorization', `Bearer ${token}`)
      .send({ empresa: 'Cascada', puesto: 'Prueba' });

    expect(created.status).toBe(201);

    const applicationId = created.body.application.id as string;

    const contact = await request(app)
      .post(`/applications/${applicationId}/contacts`)
      .set('Authorization', `Bearer ${token}`)
      .send({ nombre: 'Contacto de prueba' });

    expect(contact.status).toBe(201);

    // DELETE /me exige re-autenticación: además del JWT va la contraseña.
    const deleted = await request(app)
      .delete('/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ password });

    expect(deleted.status).toBe(204);
    expect(deleted.text).toBe('');

    // El JWT sigue siendo válido, pero ya no hay cuenta detrás. Todas las rutas
    // protegidas deben responder 401, no listas vacías ni ceros.
    const protegidas = [
      '/me',
      '/applications',
      '/stats',
      `/applications/${applicationId}/contacts`,
      `/applications/${applicationId}/interviews`,
    ];

    for (const path of protegidas) {
      const response = await request(app)
        .get(path)
        .set('Authorization', `Bearer ${token}`);

      expect(response.status, path).toBe(401);
    }

    // Antes esto llegaba a la base y fallaba con 500 por la FK `user_id`.
    const create = await request(app)
      .post('/applications')
      .set('Authorization', `Bearer ${token}`)
      .send({ empresa: 'Fantasma', puesto: 'Prueba' });

    expect(create.status).toBe(401);

    const me = await request(app)
      .get('/me')
      .set('Authorization', `Bearer ${token}`);

    expect(me.status).toBe(401);

    const login = await request(app)
      .post('/auth/login')
      .send({ email, password });

    expect(login.status).toBe(401);

    const users = await pool.query('SELECT 1 FROM users WHERE id = $1', [
      userId,
    ]);
    const applications = await pool.query(
      'SELECT 1 FROM applications WHERE user_id = $1',
      [userId],
    );
    const contacts = await pool.query(
      'SELECT 1 FROM contacts WHERE application_id = $1',
      [applicationId],
    );

    expect(users.rowCount).toBe(0);
    expect(applications.rowCount).toBe(0);
    expect(contacts.rowCount).toBe(0);
  });

  it('responde 401 si se repite con el mismo token', async () => {
    const response = await request(app)
      .delete('/me')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(401);
  });
});
