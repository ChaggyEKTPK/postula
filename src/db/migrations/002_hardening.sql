-- Endurecimiento del esquema inicial.
-- Se aplica después de 001_init.sql.

-- Mantiene updated_at sincronizado incluso si la actualización no viene de la API.
CREATE OR REPLACE FUNCTION set_applications_updated_at()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS applications_set_updated_at ON applications;

CREATE TRIGGER applications_set_updated_at
BEFORE UPDATE ON applications
FOR EACH ROW
EXECUTE FUNCTION set_applications_updated_at();

-- Evita duplicados de correo que solo difieren en mayúsculas/minúsculas.
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_key
  ON users (lower(email));

-- Las foreign keys no crean índices automáticamente.
CREATE INDEX IF NOT EXISTS idx_contacts_application
  ON contacts (application_id);

-- Índice estable para paginación keyset por (created_at, id).
CREATE INDEX IF NOT EXISTS idx_applications_user_created_id
  ON applications (user_id, created_at DESC, id DESC);

ALTER TABLE applications
  ADD CONSTRAINT applications_salario_nonnegative CHECK (
    (salario_min IS NULL OR salario_min >= 0) AND
    (salario_max IS NULL OR salario_max >= 0)
  ),
  ADD CONSTRAINT applications_salario_order CHECK (
    salario_min IS NULL OR salario_max IS NULL OR salario_min <= salario_max
  );

ALTER TABLE application_events
  ADD CONSTRAINT application_events_estado_anterior_check CHECK (
    estado_anterior IS NULL OR estado_anterior IN (
      'guardada', 'aplicado', 'entrevista', 'prueba',
      'oferta', 'rechazo', 'descartada'
    )
  ),
  ADD CONSTRAINT application_events_estado_nuevo_check CHECK (
    estado_nuevo IN (
      'guardada', 'aplicado', 'entrevista', 'prueba',
      'oferta', 'rechazo', 'descartada'
    )
  );

-- Una entrevista sin resultado queda explícitamente pendiente.
UPDATE interviews
SET resultado = 'pendiente'
WHERE resultado IS NULL;

ALTER TABLE interviews
  ALTER COLUMN resultado SET DEFAULT 'pendiente';

ALTER TABLE interviews
  ALTER COLUMN resultado SET NOT NULL;

ALTER TABLE interviews
  ADD CONSTRAINT interviews_modalidad_check CHECK (
    modalidad IS NULL OR modalidad IN (
      'presencial', 'videollamada', 'telefonica', 'otra'
    )
  );
