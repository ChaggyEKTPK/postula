-- Versionado de documentos (post-v1, Fase 5 «potencial»).
--
-- `application_documents` sigue guardando la versión vigente; cada edición
-- que cambia título o contenido deja antes una snapshot de la versión
-- anterior en esta tabla. Son filas inmutables: no llevan updated_at ni
-- trigger, porque nunca se editan. Restaurar una versión guarda a su vez
-- el estado que reemplaza, así el restore también es reversible.
-- Borrar el documento arrastra sus versiones en cascada.

CREATE TABLE application_document_versions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL
              REFERENCES application_documents(id) ON DELETE CASCADE,
  titulo      text NOT NULL,
  contenido   text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_document_versions_document_created
  ON application_document_versions (document_id, created_at DESC);
