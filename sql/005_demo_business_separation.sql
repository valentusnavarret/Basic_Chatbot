-- EJECUTAR UNA SOLA VEZ en Supabase SQL Editor antes de desplegar esta versión.
-- Crea la marca de Negocio Demo y lo separa del listado de empresas clientes.
BEGIN;
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT FALSE;

-- Identifica el registro existente por su slug o nombre, sin crear ni borrar empresas.
UPDATE businesses
SET is_demo = TRUE, updated_at = NOW()
WHERE id = (
  SELECT id
  FROM businesses
  WHERE slug = 'demo' OR lower(trim(name)) = 'negocio demo'
  ORDER BY CASE WHEN slug = 'demo' THEN 0 ELSE 1 END, created_at ASC
  LIMIT 1
);

-- Evita que haya más de un Negocio Demo.
CREATE UNIQUE INDEX IF NOT EXISTS businesses_single_demo_idx
  ON businesses (is_demo) WHERE is_demo = TRUE;
COMMIT;

-- Verificación: debe devolver una fila con is_demo = true.
SELECT id, slug, name, is_demo FROM businesses WHERE is_demo = TRUE;
