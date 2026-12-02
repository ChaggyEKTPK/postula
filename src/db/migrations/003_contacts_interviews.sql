-- Marca de edición para contactos y entrevistas.
--
-- Las tablas se crearon en 001 sin `updated_at`. Los PATCH necesitan reflejar
-- cuándo cambió un registro, así que se agrega la columna y un trigger por
-- tabla, siguiendo el patrón de `applications_set_updated_at` en 002.

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE interviews
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE OR REPLACE FUNCTION set_contacts_updated_at()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS contacts_set_updated_at ON contacts;

CREATE TRIGGER contacts_set_updated_at
BEFORE UPDATE ON contacts
FOR EACH ROW
EXECUTE FUNCTION set_contacts_updated_at();

CREATE OR REPLACE FUNCTION set_interviews_updated_at()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS interviews_set_updated_at ON interviews;

CREATE TRIGGER interviews_set_updated_at
BEFORE UPDATE ON interviews
FOR EACH ROW
EXECUTE FUNCTION set_interviews_updated_at();
