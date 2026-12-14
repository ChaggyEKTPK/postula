-- Idempotencia opcional en POST /applications (post-v1, Fase 5 «potencial»).
--
-- El cliente puede enviar `Idempotency-Key` para que un reintento (doble clic,
-- timeout que en realidad sí creó el recurso) no duplique la postulación:
-- la primera llamada crea la fila y devuelve 201; las siguientes con la
-- misma llave devuelven la misma postulación con 200. La misma llave con
-- otro cuerpo se rechaza con 409, comparando request_hash (sha256 del cuerpo
-- canónico) sin guardar el cuerpo original. Una fila por usuario+operación+
-- llave; borrar la cuenta o la postulación limpia la llave en cascada.

CREATE TABLE idempotency_keys (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  operation       text NOT NULL,
  idempotency_key text NOT NULL,
  request_hash    text NOT NULL,
  application_id  uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, operation, idempotency_key)
);

CREATE INDEX idx_idempotency_keys_user_created
  ON idempotency_keys (user_id, created_at DESC);
