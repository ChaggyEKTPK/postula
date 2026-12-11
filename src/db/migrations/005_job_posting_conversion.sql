-- Conversión de vacantes importadas en postulaciones (post-v1, Fase 2).
--
-- El vínculo vive en `applications.job_posting_id`: una postulación opcionalmente
-- nace de un borrador importado. El índice único parcial garantiza en la base
-- que un mismo borrador no se convierta dos veces, incluso con peticiones
-- simultáneas; la API responde la segunda con la postulación existente (200).
-- `converted_at` marca cuándo se convirtió el borrador (null mientras siga
-- siendo solo un borrador).

ALTER TABLE applications
  ADD COLUMN IF NOT EXISTS job_posting_id uuid
  REFERENCES job_postings(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_applications_job_posting_unique
  ON applications (job_posting_id)
  WHERE job_posting_id IS NOT NULL;

ALTER TABLE job_postings
  ADD COLUMN IF NOT EXISTS converted_at timestamptz;
