CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  nombre        text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);


CREATE TABLE applications (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  empresa      text NOT NULL,
  puesto       text NOT NULL,
  url          text,
  modalidad    text CHECK (modalidad IN ('remoto','hibrido','presencial')),
  ubicacion    text,
  salario_min  integer,
  salario_max  integer,
  moneda       char(3) DEFAULT 'MXN',
  estado       text NOT NULL DEFAULT 'guardada'
               CHECK (estado IN ('guardada','aplicado','entrevista','prueba','oferta','rechazo','descartada')),
  fuente       text,
  notas        text,
  aplicado_en  date,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE application_events (
  id             bigserial PRIMARY KEY,
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  estado_anterior text,
  estado_nuevo   text NOT NULL,
  nota           text,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE contacts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  nombre         text NOT NULL,
  rol            text,
  email          text,
  linkedin       text,
  notas          text,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE interviews (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  etapa          text NOT NULL,
  fecha          timestamptz NOT NULL,
  modalidad      text,
  entrevistador  text,
  notas          text,
  resultado      text CHECK (resultado IN ('pendiente','paso','no_paso')),
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_applications_user_created ON applications (user_id, created_at DESC);
CREATE INDEX idx_applications_user_estado  ON applications (user_id, estado);
CREATE INDEX idx_events_application        ON application_events (application_id, created_at DESC);
CREATE INDEX idx_interviews_fecha          ON interviews (application_id, fecha);
