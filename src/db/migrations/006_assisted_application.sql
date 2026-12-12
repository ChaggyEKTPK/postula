-- Postulación asistida (post-v1, Fase 3): documentos y checklist.
--
-- `application_documents` guarda borradores de texto por postulación (CV,
-- carta u otro). El contenido lo genera el servidor con plantillas
-- deterministas y luego la persona lo edita; no hay historial de versiones
-- en esta fase: un PATCH actualiza la fila y `updated_at` marca el cambio.
--
-- `application_checklist_items` son los pasos manuales de la postulación
-- (aplicar, dar seguimiento, preparar entrevista...): `orden` manda en el
-- listado y `completado` es la marca del usuario.

CREATE TABLE application_documents (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  tipo           text NOT NULL DEFAULT 'otro'
                 CHECK (tipo IN ('cv','carta','otro')),
  titulo         text NOT NULL,
  contenido      text NOT NULL DEFAULT '',
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE application_checklist_items (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  texto          text NOT NULL,
  completado     boolean NOT NULL DEFAULT false,
  orden          integer NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (orden >= 0)
);

CREATE INDEX idx_documents_application_created
  ON application_documents (application_id, created_at DESC);
CREATE INDEX idx_checklist_application_orden
  ON application_checklist_items (application_id, orden, created_at);

-- Mismo patrón de trigger de 003/004: al editar un documento o un paso,
-- updated_at refleja el cambio.
CREATE OR REPLACE FUNCTION set_application_documents_updated_at()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS application_documents_set_updated_at ON application_documents;

CREATE TRIGGER application_documents_set_updated_at
BEFORE UPDATE ON application_documents
FOR EACH ROW
EXECUTE FUNCTION set_application_documents_updated_at();

CREATE OR REPLACE FUNCTION set_application_checklist_items_updated_at()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS application_checklist_items_set_updated_at ON application_checklist_items;

CREATE TRIGGER application_checklist_items_set_updated_at
BEFORE UPDATE ON application_checklist_items
FOR EACH ROW
EXECUTE FUNCTION set_application_checklist_items_updated_at();
