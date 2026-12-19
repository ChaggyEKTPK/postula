# Postula

[![CI](https://github.com/ChaggyEKTPK/postula/actions/workflows/ci.yml/badge.svg)](https://github.com/ChaggyEKTPK/postula/actions/workflows/ci.yml)

API REST para registrar y dar seguimiento a postulaciones de empleo: empresas, puestos, estados, contactos, entrevistas y estadísticas. Como expansión posterior a la v1, incluye importar vacantes por URL, buscarlas con filtros y convertirlas en postulaciones, además de preparar documentos (CV y cartas con plantillas) y checklist por postulación, siempre con revisión humana.

El objetivo es contar con una herramienta personal para organizar la búsqueda de trabajo y, al mismo tiempo, servir como proyecto de portafolio backend construido con TypeScript, Express y PostgreSQL.

> **Última actualización:** 13 de diciembre de 2026.
> **Versión del contrato:** 1.8.0 (consultable en `/openapi.json`).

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
- [Endpoints implementados y planificados](#endpoints-implementados-y-planificados)
- [Visión post-v1](#visión-post-v1)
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
- Pool de conexiones a PostgreSQL con `pg`.
- **Capa de autenticación**: hash con bcrypt (coste 12), firma/verificación JWT (HS256, 7 días), esquemas Zod de registro/login, servicio de registro/login/perfil y middlewares de validación, autenticación y errores. `requireAuth` comprueba además que la cuenta siga existiendo, así que el token de una cuenta borrada recibe `401` en todas las rutas protegidas.
- **Endpoints HTTP de auth**: `POST /auth/register`, `POST /auth/login`, `GET /me` y `DELETE /me`.
- **Borrado de cuenta**: `DELETE /me` exige la contraseña actual en el cuerpo y elimina el usuario y, en cascada, sus postulaciones, contactos, entrevistas e historial de estados.
- `src/app.ts` separado de `src/server.ts`, con `express.json()`, ruta 404 y manejador central de errores.
- Helmet, `x-powered-by` desactivado, `trust proxy` y rate limiting en `/auth` (20 intentos por IP cada 15 minutos).
- `GET /ready` (y su alias `/health/ready`) para comprobar la conexión a PostgreSQL.
- Apagado limpio con `SIGTERM`/`SIGINT` y `pool.end()`.
- Migraciones SQL con runner propio (`npm run db:migrate`), tabla `schema_migrations` y checksums.
- Migración `002_hardening.sql`: trigger de `updated_at`, email insensible a mayúsculas, índices y checks de integridad.
- Migración `003_contacts_interviews.sql`: `updated_at` y triggers para contactos y entrevistas.
- Migración `004_job_postings.sql`: tabla de vacantes importadas, con único `(user_id, url)` y trigger `updated_at`.
- Migración `005_job_posting_conversion.sql`: vínculo `applications.job_posting_id` (índice único parcial) y `job_postings.converted_at`.
- Migración `006_assisted_application.sql`: tablas `application_documents` y `application_checklist_items`, con triggers `updated_at`.
- Migración `007_profiles.sql`: tabla `profiles` (perfil profesional, una fila por usuario) con trigger `updated_at`.
- Migraciones `008_document_versions.sql` y `009_idempotency_keys.sql`: snapshots de documentos y llaves de idempotencia del alta.
- Tipos de Express para `req.user`.
- Configuración de build y ejecución en producción.
- Despliegue de la API en **Render** y base de datos administrada en **Neon**.
- CI con GitHub Actions: migraciones, typecheck, build y tests.
- **CRUD de postulaciones**: crear, listar con filtros, ver detalle con historial, editar, cambiar estado y borrar.
- **Historial de estados**: cada cambio se registra en `application_events` dentro de la misma transacción (`SELECT ... FOR UPDATE`).
- **Paginación keyset** por `(created_at, id)` y filtros por estado, empresa, fechas y texto.
- **Contactos y entrevistas** anidados a cada postulación, con ownership en dos niveles, validación de fechas ISO 8601 y listados paginados.
- **Historial paginado**: `GET /applications/:id/events`; el detalle incluye como máximo los 100 eventos más recientes.
- **Vacantes importadas por URL** (`POST /job-postings/import-url`, post-v1 Fase 1): descarga anti-SSRF (solo http/https sin credenciales, DNS público obligatorio, redirects revalidados, timeout de 8 s y tope de 512 KB), extracción JSON-LD/OpenGraph y borrador persistido con reimportación idempotente. Listado paginado con filtros (`q`, `empresa`, `modalidad`, `ubicacion`, `desde`, `hasta`) y detalle por id. La Fase 2 (`1.5.0`) suma la conversión a postulación enlazada (`POST /job-postings/:id/applications`): copia los campos, usa el host como empresa de respaldo, guarda la URL final de la vacante y no duplica al convertir dos veces (`201` la primera, `200` después). Las cuentas demo topan en 20 borradores.
- **Postulación asistida** (Fase 3, `1.6.0`): documentos por postulación (`cv`/`carta`/`otro`) con plantillas deterministas generadas en el servidor desde los datos guardados —sin IA— y editables, más checklist de pasos marcables con orden propio. Ownership en dos niveles; topes demo de 5 documentos y 20 pasos por postulación. Nunca envía solicitudes ni guarda credenciales de portales.
- **Perfil profesional** (`GET`/`PUT /me/profile`, Fase 4): datos estables de la persona (titular, resumen, experiencia, habilidades, formación, ubicación, teléfono y portafolio) que alimentan las plantillas de CV/carta en vez de los marcadores. Sin perfil, el GET devuelve `{ profile: null }`. En el `PUT`, lo omitido se conserva y `null` borra el campo.
- **Exportación CSV** (`GET /applications/export.csv`): descarga todas las postulaciones propias en CSV RFC 4180, orden cronológico, con escape correcto de comillas, comas y saltos de línea.
- **Cambio de contraseña autenticado** (`POST /me/password`): exige la contraseña actual; en cuentas demo responde `403` para proteger la cuenta compartida de entrevistas. Al cambiarla, los JWT ya emitidos quedan invalidados y hay que iniciar sesión de nuevo.
- **Versionado de documentos e idempotencia opcional** (Fase 5 «potencial», `1.8.0`): cada edición de un documento guarda la versión anterior (historial paginado y restore reversible), y `POST /applications` acepta la cabecera `Idempotency-Key` para que un reintento no duplique la postulación (`201` la primera vez, `200` al repetir; `409` si la llave se reusa con otro cuerpo). Sin cabecera, el alta se comporta como siempre.
- **Estadísticas**: resumen por estado y modalidad, tasas de conversión, entrevistas, contactos, serie de 6 meses y tiempo medio hasta aplicar. Incluye el contador público `GET /public/counter` para la home del portafolio (total global o solo de `COUNTER_USER_EMAIL` si está configurado; nunca expone correos).
- **Documentación OpenAPI 3.1** en `docs/openapi.yaml`, Swagger UI en `/docs` y especificación descargable en `/openapi.json`.
- **Seed demo idempotente** (`npm run db:seed`) con usuario, 12 postulaciones, contactos, entrevistas e historial coherente; bloqueado en producción y contra bases remotas.
- **Limpieza de cuentas demo** (`npm run db:cleanup`) con retención configurable, modo `--dry-run` y la misma guarda de base local que el seed.
- **Cuenta demo de entrevistas** (`npm run db:demo-interview`): la genera el dueño solo en producción, con topes de uso (20 postulaciones, 10 contactos/entrevistas por postulación, 50 escrituras cada 15 minutos) y borrado posterior a la entrevista; no existe endpoint para crearla.
- **CORS con allowlist** configurable por `CORS_ORIGINS`, preflight con caché y `X-Request-Id` expuesto al frontend.
- **Logs JSON con `pino`**, id de correlación por petición, redacción de credenciales, URL sin query string y errores sin campos internos de PostgreSQL.
- **Rate limit** de `/auth` (20 intentos por IP cada 15 minutos), `/public/stats` (60 peticiones por IP cada minuto), `/ready` y `/health/ready` (30 por IP cada minuto, porque hacen `SELECT 1` contra el pool) y escrituras autenticadas (200 por usuario cada 15 minutos; 50 en cuentas demo).
- Tests de auth, postulaciones, contactos, entrevistas, estadísticas, vacantes importadas, documentos, checklist, perfil, exportación CSV, documentación, seed, limpieza demo, cuenta demo de entrevistas, CORS, logging y rate limit con Vitest y Supertest (243 tests, incluidos los 18 de regresión de la auditoría en `test/audit/`).
- Scripts de desarrollo, compilación, ejecución y verificación de tipos.

### Todavía no implementado

- Nada de la visión post-v1, la Fase 4 ni los dos potenciales menores: importación (Fase 1), búsqueda y conversión (Fase 2), postulación asistida (Fase 3), perfil/CSV/contraseña (Fase 4), versionado de documentos e idempotencia (1.8.0) están implementados en la API. Lo que sigue vive en el sitio (Fase 6 de `chaggy-dev`: panel de cuenta y perfil) y en el uso real (Semana 8 del roadmap); el correo transaccional queda para cuando se elija proveedor.

### Fuera de alcance de la v1

Decidido, no olvidado:

- **Recuperación de contraseña** por email: cambiarla con la actual sí está implementado (`POST /me/password`); recuperarla sin sesión necesita un proveedor de correo.
- **Verificación de email**; también requiere proveedor de correo.
- **Refresh tokens**: no hay; el JWT dura 7 días. Sí hay revocación básica: cambiar la contraseña incrementa la versión de token guardada e invalida los JWT anteriores (migración `010`).
- **Retención de cuentas normales inactivas**: solo caducan las cuentas demo (`@demo.postula.local`) vía GitHub Actions; una cuenta común solo se borra con `DELETE /me`.
- **Notificaciones** (email o push).
- **Reglas de transición de estado**: hoy cualquier estado puede pasar a cualquier otro.

La v1.1 y la demo pública ya existen; estos puntos se revisarán cuando se planifique una fase posterior, como la generación de borradores con IA o la verificación de email con un proveedor de correo.

### Decisiones tras la auditoría de la demo (13 dic 2026)

La auditoría comparó las 37 operaciones de la API con la demo del portafolio
(`chaggy-dev`): la demo llama a 31, varias a medias. De ahí sale este orden:

- **La demostración completa se construye primero en la UI y en la siembra.**
  La Fase 5 de `chaggy-dev` consume lo que la 1.6.0 ya expone (filtros, cursor,
  detalle, nota de estado, estadísticas completas). En este repo solo hacen
  falta dos retoques: enriquecer la cuenta demo de entrevistas con una vacante
  borrador, una convertida, documentos y checklist de ejemplo, y acotar
  `GET /public/stats` a `COUNTER_USER_EMAIL` cuando esté fijado, igual que
  `/public/counter`, para que las cifras públicas no sumen cuentas demo.
- **Siguiente backend propio, en este orden:** perfil profesional
  (migración `007`, alimenta las plantillas de CV/carta en vez de marcadores),
  exportación CSV (`GET /applications/export.csv`) y cambio de contraseña
  autenticado. El cambio de contraseña no aplicará a cuentas demo, igual que
  el borrado de cuenta, para proteger la cuenta compartida de entrevistas.
- **Se mantiene lo ya decidido:** las cuentas demo no se borran por API (403);
  **sin retención de cuentas normales inactivas** (una pausa en la búsqueda no
  debe costar la cuenta ni sus datos); **sin reglas duras de transición de
  estado** (el tracker registra la realidad, p. ej. reaplicar a una empresa);
  sin IA externa ni envío automático a portales.
- **Después, y solo con proveedor de correo:** recuperación de contraseña,
  verificación de email y notificaciones. Antes o en paralelo, si se decide:
  versionado de documentos e idempotencia opcional en `POST /applications`.
  Refresh tokens y revocación de sesiones quedan como cambio mayor de sesión,
  no como requisito de la demo.

El detalle por fases está en el [Roadmap](#roadmap) (Fase 4 y Fase 5 post-v1) y
en `chaggy-dev/docs/FASES.md` (Fases 5, 6 y 7).

---

## Arquitectura

![Diagrama de arquitectura de Postula API](docs/assets/postula-architecture.svg)

*Vista de producción: cliente, guardas HTTP y módulos de la API en Render, Neon PostgreSQL y la limpieza diaria de cuentas demo con GitHub Actions. El detalle del esquema de datos está en [Base de datos](#base-de-datos) y la estructura de archivos, a continuación.*

```text
Cliente HTTP (curl, navegador, frontend)
                │
                ▼
        Express 5 / Node.js
          src/server.ts
     (arranque + apagado limpio)
                │
                ▼
           src/app.ts
   (middlewares, /health, /ready,
    /auth, /me, /applications, /stats,
    /public/stats, /public/counter,
    /docs, /openapi.json, 404 y errores)
                │
        ┌───────┴──────────────────────────┐
        │                                  │
  src/modules/*                    src/middleware/
  (auth, applications, contacts,   auth, validate, error,
   interviews, job-postings,       rate-limit)
   documents, checklist, profile,
   stats)
  esquemas + servicio + rutas HTTP
        │
        └──────────┐
                   ▼
           pg Pool + ownership (src/db/)
                   │
                   ▼
            PostgreSQL 18
      Docker local / Neon producción
```

La app está separada en capas: `server.ts` arranca el proceso y gestiona `SIGTERM`/`SIGINT`; `app.ts` monta Express, los middlewares y las rutas; los módulos contienen esquemas, servicios y rutas; y el pool centraliza la conexión a PostgreSQL.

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
| Zod 4 | Validación de variables de entorno y cuerpos de petición |
| `pg` | Cliente y pool de PostgreSQL |
| bcryptjs | Hash de contraseñas (implementado) |
| jsonwebtoken | Firma y verificación de JWT (implementado) |
| Helmet | Cabeceras HTTP de seguridad |
| express-rate-limit | Límite de intentos en `/auth`, peticiones a `/public/stats` y escrituras por usuario |
| cors | Allowlist de orígenes y preflight |
| pino + pino-http | Logs JSON y registro de peticiones |
| swagger-ui-express + yaml | Swagger UI y carga del contrato OpenAPI |
| tsx | Ejecución de TypeScript en desarrollo |
| Vitest + Supertest | Tests unitarios y de integración |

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

### 5. Aplicar las migraciones

```bash
npm run db:migrate
```

El comando lee los archivos de `src/db/migrations/` en orden, ejecuta los pendientes dentro de una transacción y registra cada uno en la tabla `schema_migrations` con un checksum. Es seguro ejecutarlo varias veces: si todo está aplicado, responde “Todo al día”.

Comandos auxiliares:

```bash
npm run db:migrate -- --status     # ver aplicadas y pendientes
npm run db:migrate -- --baseline   # marcar como aplicadas sin ejecutar
```

`--baseline` solo sirve para una base que ya tenía el esquema antes de existir el runner. No lo uses en una base vacía.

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
 schema_migrations
```

> El runner detecta si editaste una migración ya aplicada y aborta. Para cambiar el esquema se crea un archivo nuevo (`003_...`), nunca se modifica uno anterior. Para reiniciar la base desde cero puedes usar `docker compose down -v` y volver a levantar el contenedor, pero **ese comando borra todos los datos locales**.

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
{"level":30,"time":"2026-12-07T12:00:00.000Z","service":"postula","port":3000,"msg":"Postula escuchando"}
```

Los logs son JSON en stdout para que Render pueda filtrarlos por `level`, `reqId` o `statusCode`. Cada respuesta incluye `X-Request-Id`: si el cliente manda uno válido se reutiliza; si no, se genera un UUID. Las cabeceras `authorization`, `cookie` y `set-cookie` se redactan, y los chequeos `/health` y `/ready` no se registran.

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
LOG_LEVEL=info
CORS_ORIGINS=http://localhost:4321
DATABASE_URL=postgres://postula:postula@localhost:5432/postula
ALLOW_DEMO_CLEANUP=0
ALLOW_DEMO_ACCOUNT_SEED=0
# COUNTER_USER_EMAIL=
JWT_SECRET=reemplaza-esto-con-la-salida-de-openssl-rand-hex-32
```

| Variable | Obligatoria | Valor por defecto | Descripción |
|---|---|---|---|
| `NODE_ENV` | No | `development` | Entorno: `development`, `production` o `test`. |
| `PORT` | No | `3000` | Puerto HTTP donde escucha la API. |
| `LOG_LEVEL` | No | `info` | Nivel de `pino`: `fatal`, `error`, `warn`, `info`, `debug`, `trace` o `silent`. En tests se fuerza `silent`. |
| `CORS_ORIGINS` | No | `http://localhost:4321` fuera de producción | Orígenes permitidos, separados por comas y sin ruta final. En producción, si se omite, solo se acepta el mismo origen. |
| `DATABASE_URL` | Sí | — | Cadena de conexión a PostgreSQL. Debe empezar por `postgres://` o `postgresql://`. |
| `ALLOW_DEMO_CLEANUP` | No | `0` | Solo afecta a `npm run db:cleanup`. En producción debe valer `1` para habilitar la limpieza; en local se ignora porque el host ya debe ser local. |
| `ALLOW_DEMO_ACCOUNT_SEED` | No | `0` | Solo afecta a `npm run db:demo-interview`. Debe valer `1` en la terminal del dueño (nunca en Render) para generar la cuenta demo de entrevistas en producción. |
| `COUNTER_USER_EMAIL` | No | — | Cuenta cuyo total usa `GET /public/counter`. Si se omite, el contador suma todas las postulaciones; el correo nunca se expone en la respuesta. |
| `JWT_SECRET` | Sí | — | Secreto para firmar JWT. Mínimo 32 caracteres; se rechaza el valor de ejemplo. |

La aplicación valida estas variables al arrancar. Si falta una o tiene un formato inválido, el proceso termina con un mensaje de error antes de aceptar peticiones.

`JWT_SECRET` tiene una comprobación extra: el valor de `.env.example` (`reemplaza-esto-con-la-salida-de-openssl-rand-hex-32`) se rechaza siempre, porque permitiría firmar tokens con un secreto público. En `NODE_ENV=production` también se rechazan valores débiles como `secret` o `changeme`.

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

La migración `src/db/migrations/001_init.sql` crea el esquema inicial, `src/db/migrations/002_hardening.sql` agrega el trigger de `updated_at`, el índice de email insensible a mayúsculas, índices faltantes y checks de integridad, y `src/db/migrations/003_contacts_interviews.sql` añade `updated_at` y sus triggers a contactos y entrevistas. Se aplican con `npm run db:migrate`, que registra el avance en `schema_migrations`.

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
- Los `CHECK` de la base rechazan estados, modalidades, resultados y salarios inválidos.
- `users.email` es único sin distinguir mayúsculas/minúsculas mediante un índice sobre `lower(email)`.
- `applications.updated_at`, `contacts.updated_at` e `interviews.updated_at` se actualizan automáticamente con triggers (`applications_set_updated_at`, `contacts_set_updated_at` e `interviews_set_updated_at`).
- `contacts(application_id)` tiene índice propio, `interviews(application_id, fecha)` sirve para ordenar entrevistas y `applications(user_id, created_at DESC, id DESC)` queda listo para paginación keyset.
- Los índices están pensados para listar postulaciones recientes, filtrar por estado y consultar el historial y las entrevistas.

> Regla de negocio prevista: cada cambio de `estado` en `applications` debe insertar una fila en `application_events` dentro de la misma transacción.

### Datos demo (solo local)

```bash
npm run db:seed
```

Crea el usuario `demo@postula.local` con contraseña `Demo1234!` y un conjunto de 12 postulaciones repartidas en seis meses, con 5 contactos, 5 entrevistas e historial de estados coherente para que `/stats` muestre conversiones y tiempos reales.

El seed es idempotente: conserva el `id` del usuario demo y reemplaza únicamente sus postulaciones y datos dependientes dentro de una transacción. Puedes ejecutarlo las veces que quieras.

Por seguridad, se niega a ejecutarse si:

- `NODE_ENV=production`.
- El host de `DATABASE_URL` no es `localhost`, `127.0.0.1` o `::1`.

Así un `.env` de desarrollo apuntando a Neon tampoco recibe datos demo. No existe una opción `--force`.

### Limpieza de cuentas demo

```bash
npm run db:cleanup                # borra cuentas con más de 7 días
npm run db:cleanup -- --dry-run   # muestra qué borraría
npm run db:cleanup -- --days=30   # cambia la retención
```

La demo pública debe crear cuentas efímeras con el dominio `@demo.postula.local`. La limpieza borra esas cuentas cuando superan la retención; el usuario del seed (`demo@postula.local`) no coincide y se conserva. Como el borrado es en cascada, también elimina sus postulaciones, contactos, entrevistas y eventos.

En local el script exige la misma guarda que el seed: se niega a ejecutarse contra un host que no sea local. En producción (Render + Neon) necesita `ALLOW_DEMO_CLEANUP=1`, para que solo un cron configurado a propósito pueda borrar cuentas demo. Sin esa variable responde con un error explicativo.

La limpieza diaria ya está programada con GitHub Actions (`.github/workflows/demo-cleanup.yml`): corre `npm run db:cleanup` a las 03:00 UTC con `ALLOW_DEMO_CLEANUP=1` y los secretos del repo, sin costo en Render. Las corridas manuales desde la pestaña Actions nacen en modo `--dry-run`.

### Cuenta demo para entrevistas (solo producción)

Para una entrevista de trabajo puedes generar una cuenta compartida y acotada, sin endpoint público. La ejecuta el dueño desde su terminal contra Neon:

```bash
NODE_ENV=production ALLOW_DEMO_ACCOUNT_SEED=1 \
DATABASE_URL='tu cadena pooled de Neon' \
  npm run db:demo-interview

# Al terminar la entrevista:
NODE_ENV=production ALLOW_DEMO_ACCOUNT_SEED=1 \
DATABASE_URL='tu cadena pooled de Neon' \
  npm run db:demo-interview:delete
```

- Crea o recrea `entrevista@demo.postula.local` con una contraseña aleatoria que se muestra **una sola vez** y un dataset pequeño (3 postulaciones con historial, 1 contacto, 1 entrevista, 2 vacantes importadas —una ya convertida—, 2 documentos y 3 pasos de checklist). Al recrearla, la contraseña y los tokens anteriores dejan de servir. Acepta `-- --dry-run`.
- Solo corre en producción: exige `NODE_ENV=production`, `ALLOW_DEMO_ACCOUNT_SEED=1` en tu terminal (nunca como variable del servicio en Render) y una `DATABASE_URL` no local. En local se niega sin escribir nada.
- Es interactiva pero limitada: el entrevistador puede usarla con normalidad dentro de los topes de las cuentas demo (50 escrituras cada 15 minutos, máximo 20 postulaciones y 10 contactos/entrevistas por postulación) y no puede borrar la cuenta por API (`403`); el borrado posterior lo hace el dueño con el comando de arriba.
- Si olvidas borrarla tras la entrevista, la limpieza diaria la elimina a los 7 días como cualquier cuenta `@demo.postula.local`.

### Modelo post-v1: importación de vacantes

La migración `004_job_postings.sql` (sin tocar las aplicadas) creó la tabla de la Fase 1:

| Tabla | Propósito |
|---|---|
| `job_postings` | Borradores importados por URL: título, empresa, ubicación, modalidad, tipo de empleo, descripción, salario, moneda, fecha de publicación y origen del parseo. Único `(user_id, url)` para reimportar sin duplicar. |
| `application_documents` | Borradores `cv`/`carta`/`otro` por postulación: título y contenido editable (plantilla inicial del servidor). |
| `application_checklist_items` | Pasos marcables por postulación: texto, `completado` y `orden`. |
| `profiles` | Perfil profesional por usuario (una fila): titular, resumen, experiencia, habilidades, formación, ubicación, teléfono y portafolio. Alimenta las plantillas de documentos. |

El vínculo vive en `applications.job_posting_id` (migración `005`): al convertir, la postulación guarda el borrador de origen y `job_postings.converted_at` registra cuándo ocurrió. Una vacante puede importarse y no convertirse nunca. Para el futuro se evaluarán tablas como `job_searches` (preferencias de búsqueda) y `profiles` (perfil profesional para afinar los borradores generados).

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

### `GET /ready`

Comprueba que la API puede hablar con PostgreSQL con `SELECT 1`. También está disponible como `GET /health/ready`.

**Respuesta `200 OK`:**

```json
{ "status": "ready" }
```

Si la base no responde, devuelve `503` con `{ "status": "not_ready" }`.

```bash
curl http://localhost:3000/ready
curl http://localhost:3000/health/ready
```

### Autenticación

La autenticación ya está disponible:

| Método | Ruta | Respuesta |
|---|---|---|
| `POST` | `/auth/register` | `201` con `{ user }`. |
| `POST` | `/auth/login` | `200` con `{ token, user }`. |
| `GET` | `/me` | `200` con `{ user }`; requiere `Authorization: Bearer <token>`. |

Ejemplo de registro y login:

```bash
curl -X POST http://localhost:3000/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"email":"diego@example.com","password":"Password123!","nombre":"Diego"}'

curl -X POST http://localhost:3000/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"diego@example.com","password":"Password123!"}'
```

El login devuelve un JWT de 7 días. En las rutas protegidas se envía como:

```text
Authorization: Bearer <token>
```

### Postulaciones

Todas las rutas requieren `Authorization: Bearer <token>` y solo operan sobre las postulaciones del usuario autenticado. Un recurso de otro usuario responde `404`.

| Método | Ruta | Respuesta |
|---|---|---|
| `POST` | `/applications` | `201` con `{ application }`. |
| `GET` | `/applications` | `200` con `{ applications, nextCursor }`. |
| `GET` | `/applications/:id` | `200` con `{ application, events }` (máximo 100 eventos recientes). |
| `PATCH` | `/applications/:id` | `200` con `{ application }`. No acepta `estado`. |
| `PATCH` | `/applications/:id/estado` | `200` con `{ application, event }`. |
| `GET` | `/applications/:id/events` | `200` con `{ events, nextCursor }`. |
| `DELETE` | `/applications/:id` | `204` sin cuerpo. |

Crear una postulación:

```bash
curl -X POST http://localhost:3000/applications \
  -H 'Authorization: Bearer <token>' \
  -H 'Content-Type: application/json' \
  -d '{
    "empresa": "Acme",
    "puesto": "Backend Developer",
    "modalidad": "remoto",
    "salario_min": 30000,
    "salario_max": 45000,
    "url": "https://example.com/vacante"
  }'
```

La respuesta `201` incluye la postulación con `estado: "guardada"` y crea el evento inicial `NULL → guardada`.

Listar con filtros y paginación:

```bash
curl 'http://localhost:3000/applications?estado=aplicado&empresa=acme&limit=20' \
  -H 'Authorization: Bearer <token>'
```

| Parámetro | Uso |
|---|---|
| `estado` | Uno de los siete estados. |
| `empresa` | Coincidencia parcial, sin distinguir mayúsculas. |
| `desde`, `hasta` | Fechas `YYYY-MM-DD` sobre `created_at`. |
| `q` | Busca en `empresa` y `puesto`. |
| `limit` | 1–100, por defecto 20. |
| `cursor` | Valor opaco de `nextCursor` para la página siguiente. |

La paginación es keyset por `(created_at, id)`: no se repiten ni se saltan filas aunque se creen postulaciones entre páginas. El historial completo de estados se consulta en `GET /applications/:id/events` con los mismos parámetros `limit` y `cursor`.

Cambiar el estado:

```bash
curl -X PATCH http://localhost:3000/applications/<id>/estado \
  -H 'Authorization: Bearer <token>' \
  -H 'Content-Type: application/json' \
  -d '{"estado": "entrevista", "nota": "Llamada agendada"}'
```

El cambio y el evento se guardan en una sola transacción. Si el estado es el mismo, responde `200` con `event: null` y no duplica historial. La primera vez que pasa a `aplicado`, `aplicado_en` se rellena con la fecha actual si estaba vacío.

### Contactos y entrevistas

Contactos y entrevistas son subrecursos de una postulación. Todas las rutas requieren `Authorization: Bearer <token>`; si la postulación no pertenece al usuario, responden `404` igual que si no existiera.

#### Contactos

| Método | Ruta | Respuesta |
|---|---|---|
| `GET` | `/applications/:id/contacts` | `200` con `{ contacts, nextCursor }`. |
| `POST` | `/applications/:id/contacts` | `201` con `{ contact }`. |
| `PATCH` | `/applications/:id/contacts/:contactId` | `200` con `{ contact }`. |
| `DELETE` | `/applications/:id/contacts/:contactId` | `204` sin cuerpo. |

Crear un contacto:

```bash
curl -X POST http://localhost:3000/applications/<id>/contacts \
  -H 'Authorization: Bearer <token>' \
  -H 'Content-Type: application/json' \
  -d '{"nombre":"Ana Pérez","rol":"Reclutadora","email":"ana@example.com","linkedin":"https://linkedin.com/in/ana"}'
```

`nombre` es obligatorio (1–120). `rol` (máx. 80), `email`, `linkedin` y `notas` (máx. 2000) son opcionales; una cadena vacía o `null` los guarda como `null`. El listado va del más antiguo al más nuevo y acepta `limit` (1–200, por defecto 50) y `cursor`.

#### Entrevistas

| Método | Ruta | Respuesta |
|---|---|---|
| `GET` | `/applications/:id/interviews` | `200` con `{ interviews, nextCursor }`. |
| `POST` | `/applications/:id/interviews` | `201` con `{ interview }`. |
| `PATCH` | `/applications/:id/interviews/:interviewId` | `200` con `{ interview }`. |
| `DELETE` | `/applications/:id/interviews/:interviewId` | `204` sin cuerpo. |

Agendar una entrevista:

```bash
curl -X POST http://localhost:3000/applications/<id>/interviews \
  -H 'Authorization: Bearer <token>' \
  -H 'Content-Type: application/json' \
  -d '{"etapa":"Técnica","fecha":"2026-12-10T15:00:00-06:00","modalidad":"videollamada","entrevistador":"Ana"}'
```

| Campo | Regla |
|---|---|
| `etapa` | Obligatorio, texto libre de 1–80 caracteres. |
| `fecha` | Obligatorio, ISO 8601 **con zona horaria** (`...Z` o `-06:00`). |
| `modalidad` | Opcional: `presencial`, `videollamada`, `telefonica` u `otra`. |
| `entrevistador` | Opcional, máx. 120. |
| `notas` | Opcional, máx. 2000. |
| `resultado` | `pendiente` por defecto; también `paso` o `no_paso`. |

El listado ordena por `fecha` ascendente (las próximas primero) y acepta `limit` (1–200, por defecto 50) y `cursor`. Crear una entrevista no cambia el estado de la postulación: eso se hace explícitamente con `PATCH /applications/:id/estado`.

#### Vacantes importadas por URL

| Método | Ruta | Respuesta |
|---|---|---|
| `POST` | `/job-postings/import-url` | `201` con `{ jobPosting }` al crear el borrador; `200` si la URL ya estaba importada. |
| `GET` | `/job-postings` | `200` con `{ jobPostings, nextCursor }`. |
| `GET` | `/job-postings/:id` | `200` con `{ jobPosting }`. |
| `POST` | `/job-postings/:id/applications` | `201` con `{ application }` al convertir; `200` con la misma postulación si ya estaba convertida. |

```bash
curl -X POST http://localhost:3000/job-postings/import-url \
  -H 'Authorization: Bearer <token>' \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://empleos.example.com/vacantes/123"}'
```

El cuerpo solo acepta `{ "url": "..." }` (http/https, sin credenciales embebidas). La API descarga la página con guardas anti-SSRF —host con DNS público (nada de privadas, loopback, link-local ni sufijos internos), redirects revalidados con un máximo de 3, timeout de 8 segundos, tope de 512 KB y solo `text/html`— y extrae título, empresa, ubicación, modalidad, tipo de empleo, descripción, salario y fecha desde JSON-LD (`JobPosting`) o, si no existe, desde OpenGraph.

Errores propios de la importación: `400` si la URL es inválida o apunta a un host interno, `422` si la página no entrega una vacante reconocible (por ejemplo, un portal que exige JavaScript), `502` si la descarga falla o el sitio responde error, y `403` en cuentas demo que ya tienen 20 borradores. Reimportar la misma URL actualiza el borrador en vez de duplicarlo. El listado acepta además `q` (título, empresa y descripción), `empresa`, `modalidad`, `ubicacion`, `desde` y `hasta`. Convertir un borrador es `POST /job-postings/:id/applications` (sin cuerpo): copia título, empresa, ubicación, modalidad y salario —el host de la URL hace de empresa si el borrador no la trae—, guarda la URL final de la vacante en `url` para volver a ella, crea el evento inicial y marca `converted_at`. Un borrador ajeno o inexistente responde `404`; una cuenta demo sin cupo de postulaciones, `403`.

#### Documentos y checklist

| Método | Ruta | Respuesta |
|---|---|---|
| `GET` | `/applications/:id/documents` | `200` con `{ documents, nextCursor }`. |
| `POST` | `/applications/:id/documents` | `201` con `{ document }`. |
| `PATCH` | `/applications/:id/documents/:documentId` | `200` con `{ document }`. |
| `DELETE` | `/applications/:id/documents/:documentId` | `204` sin cuerpo. |
| `GET` | `/applications/:id/checklist` | `200` con `{ checklistItems }` (completo, por `orden`). |
| `POST` | `/applications/:id/checklist` | `201` con `{ item }`. |
| `PATCH` | `/applications/:id/checklist/:itemId` | `200` con `{ item }`. |
| `DELETE` | `/applications/:id/checklist/:itemId` | `204` sin cuerpo. |

```bash
# CV generado por plantilla, listo para editar:
curl -X POST http://localhost:3000/applications/<id>/documents \
  -H 'Authorization: Bearer <token>' \
  -H 'Content-Type: application/json' \
  -d '{"tipo":"cv"}'

# Paso del checklist:
curl -X POST http://localhost:3000/applications/<id>/checklist \
  -H 'Authorization: Bearer <token>' \
  -H 'Content-Type: application/json' \
  -d '{"texto":"Enviar segunda carta de seguimiento"}'
```

Al crear un documento solo se pide `tipo` (`cv`, `carta` u `otro`): sin `contenido`, el servidor rellena una plantilla determinista con empresa, puesto, modalidad, ubicación, salario y notas de la postulación —y la descripción de la vacante si nació de una importación—. Si completaste tu perfil profesional (`PUT /me/profile`), la plantilla toma de ahí titular, resumen, experiencia, habilidades y formación; lo que falte queda como marcador `[Completa: …]`. No hay IA ni experiencia inventada: lo personal queda como marcador (`[Completa: …]`) para rellenar al editar. Enviar `contenido` pisa la plantilla; `tipo` no se edita después (para otro tipo se crea otro documento). Las cuentas demo topan en 5 documentos por postulación (`403` al superarlos). Cada edición que cambia título o contenido guarda primero la versión anterior: se consulta el historial en `GET .../documents/:documentId/versions` y se restaura con `POST .../versions/:versionId/restore` (la restauración también deja snapshot de lo que reemplaza, así que es reversible). Se conservan las 10 snapshots más recientes por documento; las más viejas se podan en la misma transacción.

El checklist guarda pasos cortos y marcables (`completado`), ordenados por `orden` (sin `orden` explícito, el paso nuevo va al final). Las cuentas demo topan en 20 pasos por postulación. Ninguna de las dos rutas envía nada a portales: la persona revisa, edita y envía por su cuenta.

### Estadísticas

| Método | Ruta | Auth | Respuesta |
|---|---|---|---|
| `GET` | `/stats` | Sí | Resumen del usuario autenticado. |
| `GET` | `/public/stats` | No | Agregados públicos sin datos personales (globales o solo de `COUNTER_USER_EMAIL`). |
| `GET` | `/public/counter` | No | Contador público de postulaciones (global o solo de `COUNTER_USER_EMAIL`). |

```bash
curl http://localhost:3000/stats \
  -H 'Authorization: Bearer <token>'

curl http://localhost:3000/public/stats
```

`/stats` devuelve:

- Conteos por estado y modalidad.
- Tasas de respuesta, entrevista y oferta sobre las postulaciones aplicadas (`aplicado_en` no nulo), como cocientes entre 0 y 1 redondeados a 3 decimales.
- Entrevistas próximas y pasadas, y su resultado.
- Total de contactos.
- Serie de los últimos 6 meses con postulaciones y aplicadas.
- Tiempo medio en días hasta aplicar.

`/public/stats` solo expone `postulaciones`, `entrevistas`, `ofertas`, `empresas` y `actualizado_en`; nunca nombres, correos, IDs ni empresas concretas. Si `COUNTER_USER_EMAIL` está configurado, cuenta solo esa cuenta (igual que `/public/counter`, para no sumar cuentas demo ajenas); si no, son los totales globales. Responde con `Cache-Control: public, max-age=60`.

`/public/counter` solo expone `{ postulaciones }`: el total de todas las cuentas o, si `COUNTER_USER_EMAIL` está configurado, solo el de esa cuenta. Nunca expone el correo usado para filtrar. Responde con la misma caché pública de 60 segundos.

### Documentación de la API

| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| `GET` | `/docs` | No | Interfaz interactiva de Swagger UI. |
| `GET` | `/openapi.json` | No | Contrato OpenAPI 3.1 en JSON. |

```bash
# Abrir Swagger UI en el navegador
xdg-open http://localhost:3000/docs

# O descargar el contrato
curl http://localhost:3000/openapi.json
```

En producción se sirven en `https://postula-gnrq.onrender.com/docs` y `https://postula-gnrq.onrender.com/openapi.json`.

`/docs` redirige a `/docs/` para que los assets relativos de Swagger UI resuelvan correctamente. Desde “Authorize” puedes pegar el JWT de `/auth/login` y probar los endpoints privados con “Try it out”. La especificación vive en [`docs/openapi.yaml`](docs/openapi.yaml) y su versión (`1.2.0`) se mantiene alineada con `package.json`.

### Códigos de estado

| Código | Uso |
|---|---|
| `200` | Petición exitosa. |
| `201` | Recurso creado. |
| `204` | Recurso borrado, sin cuerpo. |
| `400` | Datos inválidos o JSON malformado. |
| `401` | No autenticado o credenciales inválidas. |
| `404` | Recurso o ruta no encontrada. |
| `409` | Conflicto, por ejemplo email duplicado. |
| `422` | La URL no entrega una vacante reconocible (importación por URL). |
| `429` | Demasiados intentos en `/auth` (20 por IP cada 15 minutos), demasiadas peticiones a `/public/stats` (60 por IP cada minuto) o demasiadas escrituras autenticadas (200 por usuario cada 15 minutos). |
| `500` | Error interno. |
| `502` | No se pudo descargar la URL externa indicada (importación por URL). |
| `503` | Base de datos no disponible en `/ready`. |

---

## Scripts disponibles

| Script | Comando | Descripción |
|---|---|---|
| `npm run dev` | `tsx watch --env-file-if-exists=.env src/server.ts` | Desarrollo con recarga automática. |
| `npm run build` | `tsc` | Compila TypeScript a `dist/`. |
| `npm start` | `node --env-file-if-exists=.env dist/server.js` | Ejecuta el build compilado. |
| `npm run typecheck` | `tsc --noEmit && tsc --noEmit -p tsconfig.test.json` | Verifica tipos de `src/` y de `test/`. |
| `npm run db:migrate` | `tsx --env-file-if-exists=.env src/db/migrate.ts` | Aplica migraciones pendientes. Acepta `--status` y `--baseline`. |
| `npm run db:seed` | `tsx --env-file-if-exists=.env src/db/seed-cli.ts` | Carga los datos demo locales. Bloqueado en producción y con bases remotas. |
| `npm run db:cleanup` | `tsx --env-file-if-exists=.env src/db/cleanup-cli.ts` | Borra cuentas demo antiguas. Acepta `--dry-run` y `--days=N`. |
| `npm run db:demo-interview` | `tsx --env-file-if-exists=.env src/db/demo-interview-cli.ts` | Crea/recrea la cuenta demo de entrevistas. Solo producción, con `ALLOW_DEMO_ACCOUNT_SEED=1`. Acepta `--dry-run`. |
| `npm run db:demo-interview:delete` | `tsx --env-file-if-exists=.env src/db/demo-interview-cli.ts --delete` | Borra la cuenta demo de entrevistas y sus datos. Solo producción, con `ALLOW_DEMO_ACCOUNT_SEED=1`. |
| `npm test` | `vitest run` | Ejecuta la suite de tests. |
| `npm run test:watch` | `vitest` | Tests en modo interactivo. |

Antes de cada commit, se recomienda ejecutar:

```bash
npm run typecheck
npm run build
npm test
```

### Tests

La suite cubre contraseñas, JWT, esquemas Zod, el middleware `requireAuth`, las rutas de auth, el CRUD de postulaciones y los subrecursos de contactos y entrevistas:

```text
test/
  setup.ts              carga .env y define valores para CI
  auth/
    password.test.ts    hash, verificación y salts distintos
    jwt.test.ts         firma, expiración, secreto incorrecto y alg none
    schemas.test.ts     normalización de email y límites de Zod
    middleware.test.ts  requireAuth con y sin token
    routes.test.ts      register, login, /me y borrado en cascada
    rate-limit.test.ts  bloqueo del intento 21 con 429
  http/
    body-errors.test.ts 413 por cuerpo grande y 415 por charset no UTF
  applications/
    routes.test.ts      CRUD, ownership, transacción de estados, paginación y eventos
    write-rate-limit.test.ts  límite de escrituras por usuario
  contacts/
    routes.test.ts      CRUD, ownership, validaciones, paginación y cascada
  interviews/
    routes.test.ts      CRUD, fechas ISO 8601, ownership, paginación y cascada
  job-postings/
    parse.test.ts       extracción JSON-LD/OpenGraph, rangos privados y URLs
    import.test.ts      importación, redirects, guardas SSRF, 422/502 y ownership
    convert.test.ts     filtros de búsqueda, conversión enlazada e idempotencia
  documents/
    template.test.ts    plantillas cv/carta deterministas
    routes.test.ts      generación, edición, versiones, ownership y cascada
  checklist/
    routes.test.ts      orden, completado, ownership, tope demo y cascada
  profile/
    routes.test.ts      perfil nulo inicial, upsert completo y validaciones
  stats/
    routes.test.ts      conteos, tasas, serie mensual, aislamiento y endpoint público
  db/
    seed.test.ts        datos demo, estados coherentes e idempotencia
    cleanup.test.ts     retención, dry-run y borrado de cuentas demo
    safety.test.ts      guardas de seed y limpieza por entorno y host
  cors.test.ts          allowlist, preflight, origen denegado y peticiones sin Origin
  logging.test.ts       X-Request-Id generado, reutilizado y validado
  public-stats/
    rate-limit.test.ts  bloqueo de la petición 61 con 429
```

Los tests de integración usan la base indicada en `DATABASE_URL` (PostgreSQL local o el servicio de CI) y solo crean correos con prefijo `test-auth-`, `test-apps-`, `test-contacts-`, `test-interviews-`, `test-documents-`, `test-checklist-`, `test-profile-`, `test-jobpostings-`, `test-jobpostings2-`, `test-stats-`, `test-seed-` o `test-cleanup-`; al terminar borran esas filas y, en cascada, sus postulaciones, contactos y entrevistas. Si ejecutas `npm test` sin `.env`, `test/setup.ts` usa `postgres://postula:postula@localhost:5432/postula`.

Por seguridad, `test/setup.ts` aborta si `DATABASE_URL` no apunta a un host local. En un CI con una base efímera remota hay que definir `ALLOW_REMOTE_TEST_DB=1` de forma explícita.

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
| `CORS_ORIGINS` | `https://chaggy-dev.pages.dev` |
| `ALLOW_DEMO_CLEANUP` | `0` en la API. GitHub Actions define `1` en su propio entorno para la limpieza diaria. |
| `JWT_SECRET` | Secreto de producción, distinto al local. |

Render inyecta `PORT` automáticamente. La aplicación escucha en `0.0.0.0` para que el proxy de Render pueda alcanzarla.

`CORS_ORIGINS` está configurado con el origen público definitivo, `https://chaggy-dev.pages.dev`: la demo vive en `/proyectos/postula/demo/` de ese sitio y no se usará dominio propio. Las peticiones sin `Origin` (curl, health checks) se permiten igual; `http://localhost:4321` solo aplica en desarrollo.

El deploy publica en `/openapi.json` la versión de `package.json` (hoy `1.8.0`, ya desplegada en Render). El tag `v1.0.0` corresponde al primer cierre; la `1.1.0` añadió `DELETE /me`, la `1.2.0` paginación de subrecursos y eventos, rate limit de escrituras, limpieza demo y la cuenta demo de entrevistas con topes, la `1.3.0` el contador público `/public/counter`, la `1.4.0` la importación de vacantes por URL (post-v1, Fase 1), la `1.5.0` su búsqueda con filtros y conversión a postulación (Fase 2), la `1.6.0` la postulación asistida (documentos y checklist, Fase 3), la `1.6.1` el acotamiento de `/public/stats` a `COUNTER_USER_EMAIL` con la cuenta demo enriquecida, la `1.7.0` el perfil profesional, la exportación CSV y el cambio de contraseña (Fase 4) y la `1.8.0` el versionado de documentos y la idempotencia opcional. Cada push a `main` redespliega automáticamente en Render, y las migraciones `004`–`009` ya están aplicadas en Neon (verificado el 13 de diciembre de 2026); la `010` (versión de token) debe aplicarse con la conexión directa en el próximo despliegue —al estrenarla, los JWT emitidos antes dejan de ser válidos y cada persona iniciará sesión una vez más—. En despliegues futuros deben aplicarse con la conexión directa antes de estrenar rutas nuevas.

### Neon

- PostgreSQL 18 administrado.
- Base `neondb`, rama `postula` (la única branch del proyecto).
- Para la API se usa la conexión **pooled** (host con `-pooler`).
- Las migraciones deben aplicarse con la conexión **directa**, sin `-pooler`, antes de usar auth en producción. El runner aborta si detecta `-pooler` en `DATABASE_URL`.

```bash
DATABASE_URL="postgresql://usuario:password@ep-xxx.region.aws.neon.tech/neondb?sslmode=require" \
  npm run db:migrate
```

Si la base ya tenía el esquema aplicado a mano y no existe `schema_migrations`, ejecuta una vez:

```bash
DATABASE_URL="postgresql://...@ep-xxx.../neondb?sslmode=require" \
  npm run db:migrate -- --baseline
```

### Notas del plan gratuito

- Render duerme el servicio tras inactividad.
- Neon escala el compute a cero cuando no se usa.
- Las primeras peticiones después de un periodo inactivo pueden tardar más de lo normal.

---

## Endpoints implementados y planificados

### Implementados

| Método | Ruta | Descripción |
|---|---|---|
| `POST` | `/auth/register` | Registrar un usuario. |
| `POST` | `/auth/login` | Iniciar sesión y obtener un JWT. |
| `GET` | `/me` | Obtener el perfil del usuario autenticado. |
| `DELETE` | `/me` | Eliminar la cuenta y todos sus datos en cascada (exige la contraseña actual en el cuerpo). |
| `POST` | `/me/password` | Cambiar la contraseña con la actual (403 en cuentas demo). |
| `GET` | `/me/profile` | Perfil profesional del usuario (`null` si aún no existe). |
| `PUT` | `/me/profile` | Crear o actualizar el perfil profesional: lo omitido se conserva y `null` borra el campo. |
| `GET` | `/applications` | Listar postulaciones con filtros y paginación. |
| `POST` | `/applications` | Crear una postulación y su evento inicial (acepta `Idempotency-Key` opcional). |
| `GET` | `/applications/export.csv` | Descargar las postulaciones propias en CSV. |
| `GET` | `/applications/:id` | Detalle de la postulación con sus 100 eventos más recientes. |
| `PATCH` | `/applications/:id` | Actualizar campos (no `estado`). |
| `PATCH` | `/applications/:id/estado` | Cambiar estado y registrar el evento. |
| `GET` | `/applications/:id/events` | Historial de estados paginado. |
| `DELETE` | `/applications/:id` | Eliminar la postulación. |
| `GET` | `/applications/:id/contacts` | Listar contactos de la postulación. |
| `POST` | `/applications/:id/contacts` | Crear un contacto. |
| `PATCH` | `/applications/:id/contacts/:contactId` | Actualizar un contacto. |
| `DELETE` | `/applications/:id/contacts/:contactId` | Eliminar un contacto. |
| `GET` | `/applications/:id/interviews` | Listar entrevistas de la postulación. |
| `POST` | `/applications/:id/interviews` | Agendar una entrevista. |
| `PATCH` | `/applications/:id/interviews/:interviewId` | Actualizar una entrevista. |
| `DELETE` | `/applications/:id/interviews/:interviewId` | Eliminar una entrevista. |
| `GET` | `/applications/:id/documents` | Listar documentos de la postulación (paginado). |
| `POST` | `/applications/:id/documents` | Crear un documento con plantilla generada. |
| `PATCH` | `/applications/:id/documents/:documentId` | Editar título y contenido (no el tipo). |
| `DELETE` | `/applications/:id/documents/:documentId` | Eliminar un documento. |
| `GET` | `/applications/:id/documents/:documentId/versions` | Historial de versiones del documento (paginado). |
| `POST` | `/applications/:id/documents/:documentId/versions/:versionId/restore` | Restaurar una versión anterior. |
| `GET` | `/applications/:id/checklist` | Checklist completo, ordenado por `orden`. |
| `POST` | `/applications/:id/checklist` | Agregar un paso. |
| `PATCH` | `/applications/:id/checklist/:itemId` | Editar texto, marca y orden. |
| `DELETE` | `/applications/:id/checklist/:itemId` | Eliminar un paso. |
| `GET` | `/stats` | Estadísticas privadas del usuario. |
| `GET` | `/public/stats` | Agregados públicos sin datos personales. |
| `GET` | `/public/counter` | Contador público de postulaciones. |
| `GET` | `/docs` | Documentación interactiva con Swagger UI. |
| `GET` | `/openapi.json` | Contrato OpenAPI 3.1 en JSON. |

### Importación y búsqueda de vacantes (post-v1)

La importación es **manual**: la persona pega el enlace de una vacante y la API guarda un borrador. No se hace scraping masivo ni se saltan términos de uso. La Fase 1 (importar) está implementada en la `1.4.0`; la búsqueda con filtros y la conversión a postulación, en la `1.5.0`.

| Método | Ruta | Descripción |
|---|---|---|
| `POST` | `/job-postings/import-url` | Importar una vacante por URL y guardar el borrador. Implementado (Fase 1). |
| `GET` | `/job-postings` | Buscar y listar borradores importados con filtros. Implementado (Fases 1 y 2). |
| `GET` | `/job-postings/:id` | Ver el detalle de una vacante importada. Implementado (Fase 1). |
| `POST` | `/job-postings/:id/applications` | Crear una postulación vinculada a la vacante. Implementado (Fase 2, `1.5.0`). |

### Postulación asistida (post-v1, Fase 3 implementada en la `1.6.0`)

La API prepara borradores y checklist; la persona revisa, edita, descarga y envía. **No** hay envío automático, login en portales ni almacenamiento de credenciales. Los borradores nacen de plantillas deterministas (sin IA) y se editan en sitio, sin historial de versiones en esta versión.

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/applications/:id/documents` | Listar documentos de la postulación (paginado). |
| `POST` | `/applications/:id/documents` | Crear un documento generando su plantilla (`cv`/`carta`/`otro`). |
| `PATCH` | `/applications/:id/documents/:documentId` | Editar título y contenido. |
| `DELETE` | `/applications/:id/documents/:documentId` | Eliminar un documento. |
| `GET` | `/applications/:id/documents/:documentId/versions` | Historial de versiones del documento (paginado). |
| `POST` | `/applications/:id/documents/:documentId/versions/:versionId/restore` | Restaurar una versión anterior. |
| `GET` | `/applications/:id/checklist` | Checklist completo, ordenado por `orden`. |
| `POST` | `/applications/:id/checklist` | Agregar un paso. |
| `PATCH` | `/applications/:id/checklist/:itemId` | Editar texto, marca y/o posición. |
| `DELETE` | `/applications/:id/checklist/:itemId` | Eliminar un paso. |

### Filtros previstos para `GET /applications`

- `estado`
- `empresa` (búsqueda parcial)
- `desde` y `hasta`
- `q` (búsqueda general)
- `limit` (máximo 100)
- `cursor` (paginación keyset)

Para `GET /job-postings`, los filtros implementados en la Fase 2 son: `q`, `empresa`, `modalidad`, `ubicacion`, `desde`, `hasta`, `limit` y `cursor`.

---

## Visión post-v1

La v1 sigue siendo un **tracker/CRM de postulaciones**. La expansión se hará después de `v1.0.0`, sin cambiar el esquema actual ni retrasar el portafolio:

1. **Importar vacantes por URL** — implementado en la `1.4.0`. La persona pega el enlace de una vacante; la API la descarga con guardas anti-SSRF, normaliza los datos (JSON-LD/OpenGraph) y guarda un borrador. Solo enlaces proporcionados por el usuario; nada de scraping masivo.
2. **Buscar vacantes** — implementado en la `1.5.0` sobre las vacantes importadas, con filtros por texto, empresa, modalidad, ubicación y fecha, más la conversión a postulación. Si existe una API oficial, esa fuente externa será una mejora posterior. No es una bolsa de trabajo ni un recolector indiscriminado.
3. **Postulación asistida** — implementada en la `1.6.0`: borradores de CV/carta generados con plantillas deterministas desde los datos guardados (sin IA) y checklist de pasos marcables, por postulación. La persona revisa, edita y envía manualmente.
4. **Cuenta y uso propio** — implementado en la `1.7.0`: perfil profesional que alimenta las plantillas de documentos, exportación CSV de las postulaciones y cambio de contraseña autenticado (403 en cuentas demo). Sin proveedor de correo de momento.
5. **Potencial** — versionado de documentos e idempotencia opcional implementados en la `1.8.0`; queda para después, con un proveedor de correo: recuperación de contraseña, verificación de email y notificaciones.

**Fuera de alcance:** envío automático a portales, scraping que viole términos de uso, login con credenciales de portales, CAPTCHA/2FA, almacenamiento de contraseñas de terceros y postulaciones masivas automáticas.

**Orden seguido:** v1 cerrada (`1.3.0`) → Fase 1, importar vacante por URL (`1.4.0`) → Fase 2, buscar y convertir (`1.5.0`) → Fase 3, postulación asistida (`1.6.0`) → Fase 4, cuenta y uso propio (`1.7.0`) → Fase 5, potencial (versiones e idempotencia en la `1.8.0`; el correo queda para después).

---

## Seguridad

- `.env` está ignorado por Git; solo se versiona `.env.example` con valores de ejemplo.
- Los secretos locales y los de producción son distintos.
- Las contraseñas se guardan con **bcrypt** (`bcryptjs`, coste 12), nunca en texto plano. La contraseña original nunca se devuelve en las respuestas.
- La autenticación usa **JWT HS256** firmado con `JWT_SECRET`, con expiración de 7 días. El payload contiene el `sub` (UUID del usuario) y la versión de token (`tv`), no datos sensibles.
- El login responde con el mismo error para correo inexistente y contraseña incorrecta, para no revelar qué cuentas existen.
- `DELETE /me` exige la contraseña actual: un token robado ya no basta para destruir la cuenta. Borra la cuenta y, por las claves foráneas en cascada, sus postulaciones, contactos, entrevistas e historial. El JWT deja de ser útil aunque no haya expirado.
- El cambio de contraseña (`POST /me/password`) exige la contraseña actual y responde `403` en cuentas demo, para proteger la cuenta compartida de entrevistas; al cambiarla se incrementa la versión de token en la base de datos y todos los JWT anteriores responden `401`.
- La idempotencia guarda solo el sha256 del cuerpo (nunca el cuerpo) junto a la llave; las versiones de documentos conservan el texto anterior de los documentos propios del usuario, con las 10 snapshots más recientes por documento.
- El CSV exportado neutraliza las celdas que empiezan con `=`, `+`, `-`, `@`, `|` o `%` anteponiendo un apóstrofo, para que no se ejecuten como fórmulas al abrirlo en Excel o Sheets.
- El registro está abierto: cualquiera puede crear una cuenta. Las cuentas de demo deben usar `@demo.postula.local` y se limpian con `npm run db:cleanup`; no guardes datos sensibles de terceros.
- `requireAuth` comprueba que la cuenta siga existiendo. Un JWT de una cuenta borrada ya no sirve aunque no haya expirado: todas las rutas protegidas responden `401`.
- Las escrituras autenticadas están limitadas a 200 por usuario cada 15 minutos; el resto de lecturas no consumen ese cupo.
- Los logs no guardan la query string ni los campos internos de PostgreSQL (`detail`, `hint`, `constraint`).
- Las consultas de postulaciones filtran por `user_id`; un recurso de otro usuario responde `404` para no revelar su existencia.
- PostgreSQL local se publica solo en `127.0.0.1`, no en toda la red.
- La conexión a Neon en producción usa TLS (`sslmode=require`).
- `/auth` limita a 20 intentos por IP cada 15 minutos, `/public/stats` a 60 por minuto, `/ready` y `/health/ready` a 30 por minuto (hacen `SELECT 1` contra el pool), las escrituras autenticadas a 200 por usuario cada 15 minutos y la API aplica cabeceras de Helmet.
- CORS usa una allowlist explícita (`CORS_ORIGINS`), nunca `*` con credenciales. Las peticiones sin `Origin` (curl, health checks) se permiten porque no hay navegador que las bloquee.
- El seed demo está bloqueado en producción y contra hosts remotos; no existe una bandera para forzarlo. La limpieza demo exige `ALLOW_DEMO_CLEANUP=1` en producción y un host local en desarrollo.
- La cuenta demo de entrevistas solo se genera y borra con el CLI del dueño en producción (`ALLOW_DEMO_ACCOUNT_SEED=1`, nunca en Render); las cuentas demo tienen topes de filas y de escrituras, y no pueden eliminarse por API (403).
- Los logs de `pino` redactan `authorization`, `cookie` y `set-cookie`, y no registran cuerpos de petición.
- La documentación (`/docs`, `/openapi.json`) es pública. La CSP se relaja solo en `/docs` para permitir los estilos y el script de arranque de Swagger UI; el resto de la API conserva la política estricta.
- La importación por URL valida el esquema http/https sin credenciales, exige que el host resuelva solo a direcciones públicas (bloquea privadas, loopback, link-local —incluidos los metadatos `169.254.169.254`—, las IPv6 con IPv4 privada embebida —6to4, Teredo, `::ffff:` y compatibles— y sufijos `.local`/`.internal`), revalida cada redirect, y aplica timeout de 8 segundos, tope de 512 KB y filtro `text/html` para reducir riesgos de SSRF. Queda una ventana mínima de DNS-rebinding entre la comprobación y la descarga, aceptada para este alcance.
- La postulación asistida no almacena credenciales de portales ni envía solicitudes automáticamente; los borradores se generan con plantillas deterministas en el servidor (sin IA en esta versión) y la persona los revisa y envía por su cuenta.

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

Pasó porque la base se migró a mano antes de existir el runner. Si el esquema ya está completo, marca las migraciones como aplicadas una sola vez:

```bash
npm run db:migrate -- --baseline
```

Verifica con `npm run db:migrate -- --status`. Si necesitas reiniciar el esquema local, borra el volumen con `docker compose down -v` y ejecuta `npm run db:migrate` sobre la base vacía.

### `npm run dev` falla con `--env-file-if-exists`

Tu versión de Node es menor a 22.9. Actualiza Node a una versión LTS reciente.

### Render tarda en responder

Es el comportamiento esperado del plan gratuito cuando el servicio está dormido. Reintenta después de unos segundos.

### `npm test` falla

La suite de integración necesita PostgreSQL. Levanta el contenedor (`docker compose up -d`) y confirma que `DATABASE_URL` apunta a una base con las migraciones aplicadas (`npm run db:migrate`). Los tests usan `test/setup.ts` para cargar `.env` y limpiar los correos `test-auth-*` al terminar.

---

## Roadmap

| Etapa | Estado | Contenido |
|---|---|---|
| Semana 1 | Completada | Repositorio, TypeScript, Express, `/health`, PostgreSQL local, Neon, Render y tag `v0.1.0`. |
| Semana 2 | Completada | Pool, auth HTTP, migraciones, CI y CRUD de postulaciones con historial y tests. |
| Semana 3 | Completada | Contactos y entrevistas con ownership en dos niveles, validación de fechas y tests. |
| Semana 4 | Completada | Estadísticas privadas, agregados públicos con caché y tests. |
| Semana 5 | Completada | Swagger/OpenAPI, seed demo, CORS, logging, README final y tag `v1.0.0`. |
| Semana 6 | Completada | Sitio web con Astro en repo separado (`chaggy-dev`), publicado en Cloudflare Pages, con la demo de Postula en español e inglés. |
| Semana 7 | Completada | Refactor y mejoras de TypeScript (helpers compartidos P1 en la 1.2.0; pulido y QA final en diciembre de 2026). |
| Semana 8 | Pendiente | Uso real, retroalimentación y ajustes. |
| Semana 9 | Pendiente | Aplicar + iterar; bitácora de aprendizaje. |
| Post-v1 | Opcional | Importar vacantes por URL, buscar vacantes en fuentes permitidas y postulación asistida; orden y tags por definir tras `v1.0.0`. |
| Demo completa | Pendiente | Paridad de la demo del portafolio sobre la 1.6.0 (Fase 5 en `chaggy-dev`); en este repo, siembra enriquecida de la cuenta de entrevista y `/public/stats` acotado por `COUNTER_USER_EMAIL`. Ver «Decisiones tras la auditoría de la demo». |
| Post-v1 Fase 4 | Pendiente | Cuenta y uso propio: perfil profesional (migración `007`) que alimenta las plantillas, exportación CSV y cambio de contraseña autenticado (no en cuentas demo). |
| Post-v1 Fase 5 | Opcional | Potencial: versionado de documentos, idempotencia opcional en `POST /applications` y, con proveedor de correo, recuperación de contraseña, verificación de email y notificaciones. |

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

MIT. Consulta el archivo [LICENSE](LICENSE).

---

## Autor

**Diego Aguilar** — [@ChaggyEKTPK](https://github.com/ChaggyEKTPK)

Repositorio: [github.com/ChaggyEKTPK/postula](https://github.com/ChaggyEKTPK/postula)
