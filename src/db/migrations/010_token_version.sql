-- Versión de token por usuario (revocación de sesiones al cambiar contraseña).
--
-- Cada JWT lleva la claim `tv` con la versión vigente al emitirse. Cambiar
-- la contraseña incrementa esta columna, y `requireAuth` rechaza cualquier
-- token cuya `tv` no coincida con la actual (401): así un token robado deja
-- de servir en cuanto la víctima rota su contraseña, en vez de seguir
-- válido hasta 7 días. Los tokens emitidos antes de esta migración no
-- traen `tv` y también quedan invalidados al desplegar (re-login único).

ALTER TABLE users
  ADD COLUMN token_version integer NOT NULL DEFAULT 0;
