-- Perfil profesional del usuario (post-v1, Fase 4).
--
-- Una fila por usuario (`user_id` es la clave primaria): son los datos
-- estables de la persona —titular, resumen, experiencia, habilidades—
-- que las plantillas de documentos reutilizan en cada postulación, en vez
-- de repetir los marcadores `[Completa: …]` en cada CV/carta generado.
-- Todo es nullable: un perfil recién creado puede tener solo el título.
-- El borrado de la cuenta lo elimina en cascada.

CREATE TABLE profiles (
  user_id           uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  titulo            text,
  resumen           text,
  experiencia       text,
  habilidades       text,
  formacion         text,
  ubicacion         text,
  telefono          text,
  enlace_portafolio text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- Mismo patrón de trigger de 003/004/006: al editar el perfil, updated_at
-- refleja el cambio.
CREATE OR REPLACE FUNCTION set_profiles_updated_at()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS profiles_set_updated_at ON profiles;

CREATE TRIGGER profiles_set_updated_at
BEFORE UPDATE ON profiles
FOR EACH ROW
EXECUTE FUNCTION set_profiles_updated_at();
