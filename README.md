# Postula

API REST para registrar y dar seguimiento a postulaciones de empleo: empresas, puestos, estados, contactos, entrevistas y estadísticas.

El objetivo del proyecto es contar con una herramienta personal para organizar la búsqueda de trabajo y, al mismo tiempo, servir como proyecto de portafolio backend construido con TypeScript, Express y PostgreSQL.

> **Estado del proyecto:** base inicial en desarrollo. La API todavía no incluye autenticación ni CRUD de postulaciones. Por ahora solo está disponible `GET /health`. Los endpoints marcados como planificados se irán implementando por etapas.

---

## Tabla de contenido

- [Qué incluye hoy](#qué-incluye-hoy)
- [Arquitectura](#arquitectura)
- [Stack tecnológico](#stack-tecnológico)
- [Requisitos](#requisitos)
- [Instalación y uso local](#instalación-y-uso-local)
- [Variables de entorno](#variables-de-entorno)
- [Base de datos](#base-de-datos)
- [Uso de la API](#uso-de-la-api)
- [Scripts disponibles](#scripts-disponibles)
- [Despliegue en producción](#despliegue-en-producción)
- [Endpoints planificados](#endpoints-planificados)
- [Seguridad](#seguridad)
- [Solución de problemas](#solución-de-problemas)
- [Roadmap](#roadmap)
- [Contribución](#contribución)
- [Licencia](#licencia)

---

## Qué incluye hoy

### Implementado

- Servidor HTTP con **Express 5** y **TypeScript**.
- Validación de variables de entorno al arrancar con **Zod**.
- Endpoint de salud `GET /health`.
- Esquema inicial de PostgreSQL con cinco tablas.
- PostgreSQL 18 local mediante **Docker Compose**.
- Pool de conexiones a PostgreSQL con `pg` (aún no conectado a rutas).
- Configuración de build y ejecución en producción.
- Despliegue de la API en **Render** y base de datos administrada en **Neon**.
- Scripts de desarrollo, compilación, ejecución y verificación de tipos.

### Todavía no implementado

- Registro y login de usuarios.
- Autenticación con JWT.
- CRUD de postulaciones.
- Historial de cambios de estado.
- CRUD de contactos y entrevistas.
- Filtros, paginación y estadísticas.
- Validación de cuerpos de petición con Zod.
- Manejo centralizado de errores.
- Tests automatizados.
- Documentación Swagger/OpenAPI.
- Integración continua (CI).

---

## Arquitectura

```text
Cliente HTTP (curl, navegador, frontend)
                │
                ▼
        Express 5 / Node.js
          src/server.ts
                │
        ┌───────┴────────┐
        │                │
   GET /health      (futuro) auth,
   validación       aplicaciones,
   de entorno       contactos...
                         │
                         ▼
                 pg Pool (src/db/pool.ts)
                         │
                         ▼
              PostgreSQL 18
        Docker local / Neon producción
```

En local, PostgreSQL corre en un contenedor de Docker. En producción, la API desplegada en Render se conecta a una base PostgreSQL administrada por Neon mediante TLS.

---

## Stack tecnológico

| Tecnología | Uso |
|---|---|
| Node.js 22.9+ | Runtime de JavaScript |
| TypeScript 7 | Tipado estático y compilación |
| Express 5 | Framework HTTP |
| PostgreSQL 18 | Base de datos relacional |
| Docker Compose | PostgreSQL local reproducible |
| Zod 4 | Validación de variables de entorno |
| `pg` | Cliente y pool de PostgreSQL |
| bcryptjs | Hash de contraseñas (previsto para auth) |
| jsonwebtoken | Firma y verificación de JWT (previsto para auth) |
| tsx | Ejecución de TypeScript en desarrollo |
| Vitest + Supertest | Testing (configurado, sin tests todavía) |

El proyecto usa **ESM** (`"type": "module"`) y resolución `NodeNext`. Por eso los imports internos se escriben con extensión `.js`, aunque el archivo fuente sea `.ts`.

---

## Requisitos

- **Node.js 22.9 o superior** (recomendado: última versión LTS).
  - La bandera `--env-file-if-exists`, usada por los scripts, está disponible desde Node 22.9.
- **npm** (incluido con Node).
- **Docker Engine** y **Docker Compose v2** (`docker compose`, no `docker-compose`).
- **Git**.
- Opcional: `openssl` para generar el secreto JWT.

Verifica las versiones:

```bash
node --version
npm --version
docker --version
docker compose version
```

---

## Instalación y uso local

### 1. Clonar el repositorio

```bash
git clone https://github.com/ChaggyEKTPK/postula.git
cd postula
```

### 2. Instalar dependencias

```bash
npm ci
```

`npm ci` instala exactamente las versiones del `package-lock.json`. Si vas a modificar dependencias, usa `npm install`.

### 3. Crear el archivo de entorno

```bash
cp .env.example .env
```

Genera un secreto para `JWT_SECRET`:

```bash
openssl rand -hex 32
```

Si no tienes OpenSSL, puedes usar Node:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Copia el resultado en `.env`, en la variable `JWT_SECRET`.

> `.env` contiene secretos y está ignorado por Git. Nunca lo subas al repositorio.

### 4. Levantar PostgreSQL local

```bash
docker compose up -d
docker compose ps
```

Espera a que el contenedor `postula-db` aparezca como `healthy`. Si aún no está listo, revisa los logs:

```bash
docker compose logs db
```

El contenedor usa PostgreSQL 18 y guarda los datos en el volumen `postula_postula_pgdata`. El puerto se publica solo en `127.0.0.1:5432`.

### 5. Aplicar la migración inicial

```bash
docker compose exec -T db psql -U postula -d postula < src/db/migrations/001_init.sql
```

En PowerShell, la redirección `<` no funciona igual; usa:

```powershell
Get-Content src/db/migrations/001_init.sql | docker compose exec -T db psql -U postula -d postula
```

Verifica que se crearon las tablas:

```bash
docker compose exec db psql -U postula -d postula -c '\dt'
```

Deberías ver:

```text
 users
 applications
 application_events
 contacts
 interviews
```

> La migración **no es idempotente**. Si intentas aplicarla dos veces, fallará porque las tablas ya existen. Para reiniciar la base desde cero puedes usar `docker compose down -v` y volver a levantarla, pero **ese comando borra todos los datos locales**.

### 6. Verificar tipos

```bash
npm run typecheck
```

Debe terminar sin errores.

### 7. Iniciar el servidor en desarrollo

```bash
npm run dev
```

Salida esperada:

```text
Postula escuchando en http://localhost:3000
```

`tsx watch` reinicia el servidor automáticamente cuando cambias un archivo de `src/`.

### 8. Probar el endpoint de salud

En otra terminal:

```bash
curl http://localhost:3000/health
```

Respuesta:

```json
{"status":"ok"}
```

También puedes ver los encabezados HTTP:

```bash
curl -i http://localhost:3000/health
```

### 9. Compilar y ejecutar como producción (opcional)

```bash
npm run build
npm start
```

`npm run build` genera JavaScript en `dist/`. `npm start` ejecuta `dist/server.js` y carga `.env` si existe. En producción, las variables se inyectan desde la plataforma.

---

## Variables de entorno

El archivo `.env.example` documenta las variables necesarias:

```dotenv
NODE_ENV=development
PORT=3000
DATABASE_URL=postgres://postula:postula@localhost:5432/postula
JWT_SECRET=reemplaza-esto-con-la-salida-de-openssl-rand-hex-32
```

| Variable | Obligatoria | Valor por defecto | Descripción |
|---|---|---|---|
| `NODE_ENV` | No | `development` | Entorno: `development`, `production` o `test`. |
| `PORT` | No | `3000` | Puerto HTTP donde escucha la API. |
| `DATABASE_URL` | Sí | — | Cadena de conexión a PostgreSQL. |
| `JWT_SECRET` | Sí | — | Secreto para firmar JWT. Debe tener al menos 32 caracteres. |

La aplicación valida estas variables al arrancar. Si falta una o tiene un formato inválido, el proceso termina con un mensaje de error antes de aceptar peticiones.

### Base de datos local

```dotenv
DATABASE_URL=postgres://postula:postula@localhost:5432/postula
```

### Base de datos en Neon (producción)

La cadena de Neon debe incluir `sslmode=require`:

```text
postgresql://usuario:password@host-pooler.region.aws.neon.tech/neondb?sslmode=require
```

No publiques esta cadena. Configúrala directamente en las variables de entorno de Render.

---

## Base de datos

La migración `src/db/migrations/001_init.sql` crea el esquema inicial.

```mermaid
erDiagram
    users ||--o{ applications : tiene
    applications ||--o{ application_events : registra
    applications ||--o{ contacts : tiene
    applications ||--o{ interviews : agenda
```

### Tablas

| Tabla | Propósito |
|---|---|
| `users` | Usuarios de la API. `email` es único y `password_hash` guarda el hash, nunca la contraseña en texto plano. |
| `applications` | Postulaciones: empresa, puesto, URL, modalidad, ubicación, salario, estado, notas y fecha de aplicación. |
| `application_events` | Historial de cambios de estado de cada postulación. |
| `contacts` | Personas de contacto asociadas a una postulación. |
| `interviews` | Entrevistas asociadas a una postulación. |

### Valores permitidos

- `applications.modalidad`: `remoto`, `hibrido`, `presencial`.
- `applications.estado`: `guardada`, `aplicado`, `entrevista`, `prueba`, `oferta`, `rechazo`, `descartada`.
- `interviews.resultado`: `pendiente`, `paso`, `no_paso`.

### Reglas del esquema

- Las llaves primarias de `users`, `applications`, `contacts` e `interviews` son UUID generados con `gen_random_uuid()`.
- `application_events.id` usa `bigserial` porque es un historial interno.
- Las fechas con hora usan `timestamptz` (UTC). `aplicado_en` usa `date` porque solo importa el día.
- Las relaciones usan `ON DELETE CASCADE`: al borrar un usuario se borran sus postulaciones y, en cascada, sus eventos, contactos y entrevistas.
- Los `CHECK` de la base rechazan estados, modalidades o resultados inválidos.
- Los índices están pensados para listar postulaciones recientes, filtrar por estado y consultar el historial y las entrevistas.

> Regla de negocio prevista: cada cambio de `estado` en `applications` debe insertar una fila en `application_events` dentro de la misma transacción.

---

## Uso de la API

### URL base

| Entorno | URL |
|---|---|
| Local | `http://localhost:3000` |
| Producción | `https://postula-gnrq.onrender.com` |

### `GET /health`

Comprueba que el proceso HTTP está vivo. No consulta la base de datos.

**Autenticación:** no requiere.

**Respuesta `200 OK`:**

```json
{
  "status": "ok"
}
```

Ejemplo local:

```bash
curl http://localhost:3000/health
```

Ejemplo producción:

```bash
curl https://postula-gnrq.onrender.com/health
```

> El plan gratuito de Render duerme el servicio tras un periodo de inactividad. La primera petición puede tardar entre 30 y 60 segundos.

### Códigos de estado previstos

| Código | Uso |
|---|---|
| `200` | Petición exitosa. |
| `201` | Recurso creado (futuro CRUD). |
| `400` | Datos inválidos (futuro). |
| `401` | No autenticado (futuro). |
| `403` | Sin permisos (futuro). |
| `404` | Recurso no encontrado (futuro). |
| `409` | Conflicto, por ejemplo email duplicado (futuro). |
| `500` | Error interno. |

---

## Scripts disponibles

| Script | Comando | Descripción |
|---|---|---|
| `npm run dev` | `tsx watch --env-file-if-exists=.env src/server.ts` | Desarrollo con recarga automática. |
| `npm run build` | `tsc` | Compila TypeScript a `dist/`. |
| `npm start` | `node --env-file-if-exists=.env dist/server.js` | Ejecuta el build compilado. |
| `npm run typecheck` | `tsc --noEmit` | Verifica tipos sin generar archivos. |
| `npm test` | `vitest run` | Ejecuta la suite de tests (aún sin tests). |
| `npm run test:watch` | `vitest` | Tests en modo interactivo. |

Antes de cada commit, se recomienda ejecutar:

```bash
npm run typecheck
npm run build
```

---

## Despliegue en producción

La API está desplegada en **Render** y la base de datos en **Neon**.

### Render

- **URL:** https://postula-gnrq.onrender.com
- **Build command:** `npm ci --include=dev && npm run build`
- **Start command:** `node dist/server.js`
- **Health check path:** `/health`
- **Región:** Ohio (US East), alineada con Neon.

`--include=dev` es necesario porque `NODE_ENV=production` hace que `npm ci` omita las dependencias de desarrollo, y `tsc` está en `devDependencies`.

Variables configuradas en Render:

| Variable | Valor |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Cadena pooled de Neon con `sslmode=require`. |
| `JWT_SECRET` | Secreto de producción, distinto al local. |

Render inyecta `PORT` automáticamente. La aplicación escucha en `0.0.0.0` para que el proxy de Render pueda alcanzarla.

### Neon

- PostgreSQL 18 administrado.
- Base `neondb`, rama `main`.
- Para la API se usa la conexión **pooled** (host con `-pooler`).
- Para migraciones futuras se recomienda la conexión **directa**, sin `-pooler`.

### Notas del plan gratuito

- Render duerme el servicio tras inactividad.
- Neon escala el compute a cero cuando no se usa.
- Las primeras peticiones después de un periodo inactivo pueden tardar más de lo normal.

---

## Endpoints planificados

Los siguientes endpoints **todavía no están implementados**. Se documentan para dejar claro el alcance previsto; las rutas exactas pueden ajustarse durante la implementación.

### Autenticación

| Método | Ruta | Descripción |
|---|---|---|
| `POST` | `/auth/register` | Registrar un usuario. |
| `POST` | `/auth/login` | Iniciar sesión y obtener un JWT. |
| `GET` | `/me` | Obtener el perfil del usuario autenticado. |

### Postulaciones

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/applications` | Listar postulaciones del usuario. |
| `POST` | `/applications` | Crear una postulación. |
| `GET` | `/applications/:id` | Obtener una postulación. |
| `PATCH` | `/applications/:id` | Actualizar una postulación. |
| `DELETE` | `/applications/:id` | Eliminar una postulación. |
| `PATCH` | `/applications/:id/estado` | Cambiar el estado y registrar el evento. |
| `GET` | `/applications/:id/events` | Consultar el historial de estados. |

### Contactos y entrevistas

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/applications/:id/contacts` | Listar contactos. |
| `POST` | `/applications/:id/contacts` | Crear un contacto. |
| `PATCH` | `/applications/:id/contacts/:contactId` | Actualizar un contacto. |
| `DELETE` | `/applications/:id/contacts/:contactId` | Eliminar un contacto. |
| `GET` | `/applications/:id/interviews` | Listar entrevistas. |
| `POST` | `/applications/:id/interviews` | Agendar una entrevista. |
| `PATCH` | `/applications/:id/interviews/:interviewId` | Actualizar una entrevista. |
| `DELETE` | `/applications/:id/interviews/:interviewId` | Eliminar una entrevista. |

### Estadísticas y documentación

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/stats` | Estadísticas privadas del usuario. |
| `GET` | `/public/stats` | Estadísticas públicas sin datos personales. |
| `GET` | `/docs` | Documentación interactiva con Swagger. |

### Filtros previstos para `GET /applications`

- `estado`
- `empresa` (búsqueda parcial)
- `desde` y `hasta`
- `q` (búsqueda general)
- `limit` (máximo 100)
- `cursor` (paginación keyset)

---

## Seguridad

- `.env` está ignorado por Git; solo se versiona `.env.example` con valores de ejemplo.
- Los secretos locales y los de producción son distintos.
- Las contraseñas se guardarán con **bcrypt** (`bcryptjs`), nunca en texto plano.
- La autenticación usará **JWT** firmado con `JWT_SECRET`.
- PostgreSQL local se publica solo en `127.0.0.1`, no en toda la red.
- La conexión a Neon en producción usa TLS (`sslmode=require`).
- La API aún no tiene autenticación; no debe usarse para almacenar datos reales hasta que esa capa esté implementada.

Si un secreto se filtra:

1. Rótalo inmediatamente en el proveedor correspondiente.
2. Actualiza la variable en Render y en tu `.env` local.
3. Verifica que no haya quedado en el historial de Git.

---

## Solución de problemas

### `ECONNREFUSED 127.0.0.1:5432`

PostgreSQL no está levantado o no está listo.

```bash
docker compose up -d
docker compose ps
```

Espera el estado `healthy`.

### `EADDRINUSE: address already in use`

El puerto 3000 está ocupado. Cambia `PORT` en `.env`:

```dotenv
PORT=3001
```

O detén el proceso que esté usando el puerto.

### La aplicación termina con “Variables de entorno inválidas”

Revisa que `.env` exista y que:

- `DATABASE_URL` no esté vacía.
- `JWT_SECRET` tenga al menos 32 caracteres.
- `PORT` sea un número entero positivo.

### El contenedor de PostgreSQL está en `Restarting`

La imagen `postgres:18` usa una ruta de datos distinta a versiones anteriores. El volumen debe montarse en `/var/lib/postgresql`, no en `/var/lib/postgresql/data`. El `docker-compose.yml` del proyecto ya usa la ruta correcta.

Si cambiaste desde una versión anterior y el volumen quedó incompatible, puedes recrearlo con:

```bash
docker compose down -v
docker compose up -d
```

**Advertencia:** `down -v` elimina el volumen y todos los datos locales.

### La migración falla porque las tablas ya existen

La migración no es idempotente. No la ejecutes dos veces. Si necesitas reiniciar el esquema local, borra el volumen con `docker compose down -v` y vuelve a aplicar la migración.

### `npm run dev` falla con `--env-file-if-exists`

Tu versión de Node es menor a 22.9. Actualiza Node a una versión LTS reciente.

### Render tarda en responder

Es el comportamiento esperado del plan gratuito cuando el servicio está dormido. Reintenta después de unos segundos.

### `npm test` no encuentra tests

La suite todavía no está implementada. El script queda preparado para cuando se agreguen los primeros tests.

---

## Roadmap

| Etapa | Estado | Contenido |
|---|---|---|
| Semana 1 | Completada | Repositorio, TypeScript, Express, `/health`, PostgreSQL local, Neon, Render y tag `v0.1.0`. |
| Semana 2 | En curso | Pool de conexiones, autenticación con bcrypt + JWT y CRUD de postulaciones. |
| Semana 3 | Pendiente | Historial de estados, contactos, entrevistas y tests. |
| Semana 4 | Pendiente | Filtros, paginación keyset, índices y estadísticas. |
| Semana 5 | Pendiente | Swagger, CI, README final, video y tag `v1.0.0`. |
| Semana 6 | Pendiente | Sitio web con Astro. |
| Semana 7 | Pendiente | Refactor y mejoras de TypeScript. |
| Semana 8 | Pendiente | Uso real, retroalimentación y ajustes. |

---

## Contribución

Este es un proyecto personal en desarrollo, pero se aceptan sugerencias y correcciones.

Antes de enviar cambios:

1. Crea una rama descriptiva.
2. Ejecuta `npm run typecheck` y `npm run build`.
3. Usa mensajes de commit siguiendo Conventional Commits:
   - `feat: ...` para funcionalidad nueva.
   - `fix: ...` para correcciones.
   - `chore: ...` para mantenimiento.
   - `docs: ...` para documentación.
4. No incluyas `.env`, secretos ni credenciales.
5. Mantén las migraciones SQL como cambios incrementales; no edites una migración ya aplicada en producción.

---

## Licencia

ISC. Consulta el campo `license` de `package.json`.

---

## Autor

**Diego Aguilar** — [@ChaggyEKTPK](https://github.com/ChaggyEKTPK)

Repositorio: [github.com/ChaggyEKTPK/postula](https://github.com/ChaggyEKTPK/postula)
