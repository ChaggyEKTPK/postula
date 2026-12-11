-- Vacantes importadas por URL (post-v1, Fase 1).
--
-- A diferencia de `applications` (el seguimiento que hace el usuario), una
-- `job_posting` es el borrador crudo extraído de una página pública: título,
-- empresa y demás campos pueden venir incompletos o en null, y se convierten
-- en postulación recién en la Fase 2. Por eso casi todo es nullable y el
-- único dato obligatorio es la URL normalizada de origen: junto a `user_id`
-- forma la clave única que hace idempotente una reimportación.

CREATE TABLE job_postings (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url             text NOT NULL,
  final_url       text,
  title           text NOT NULL,
  company         text,
  location        text,
  modality        text CHECK (modality IN ('remoto','hibrido','presencial')),
  employment_type text,
  description     text,
  salary_min      integer,
  salary_max      integer,
  currency        char(3),
  posted_at       timestamptz,
  origin          text NOT NULL DEFAULT 'open-graph'
                  CHECK (origin IN ('json-ld','open-graph')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, url),
  CHECK (salary_max IS NULL OR salary_min IS NULL OR salary_max >= salary_min)
);

CREATE INDEX idx_job_postings_user_created ON job_postings (user_id, created_at DESC);
CREATE INDEX idx_job_postings_user_company ON job_postings (user_id, company);

-- Mismo patrón de trigger que contactos/entrevistas (003): una reimportación
-- actualiza la fila y debe reflejarse en updated_at.
CREATE OR REPLACE FUNCTION set_job_postings_updated_at()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS job_postings_set_updated_at ON job_postings;

CREATE TRIGGER job_postings_set_updated_at
BEFORE UPDATE ON job_postings
FOR EACH ROW
EXECUTE FUNCTION set_job_postings_updated_at();
