-- Reparación idempotente del esquema y selección del registro completo de Negocio Demo.
-- No elimina empresas, conversaciones, leads ni conocimiento existente.
BEGIN;
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS owner_bot_knowledge (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  company TEXT NOT NULL DEFAULT '', services TEXT NOT NULL DEFAULT '', prices TEXT NOT NULL DEFAULT '',
  faq TEXT NOT NULL DEFAULT '', contact TEXT NOT NULL DEFAULT '', policies TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '', updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE owner_bot_knowledge ADD COLUMN IF NOT EXISTS company TEXT NOT NULL DEFAULT '';
ALTER TABLE owner_bot_knowledge ADD COLUMN IF NOT EXISTS services TEXT NOT NULL DEFAULT '';
ALTER TABLE owner_bot_knowledge ADD COLUMN IF NOT EXISTS prices TEXT NOT NULL DEFAULT '';
ALTER TABLE owner_bot_knowledge ADD COLUMN IF NOT EXISTS faq TEXT NOT NULL DEFAULT '';
ALTER TABLE owner_bot_knowledge ADD COLUMN IF NOT EXISTS contact TEXT NOT NULL DEFAULT '';
ALTER TABLE owner_bot_knowledge ADD COLUMN IF NOT EXISTS policies TEXT NOT NULL DEFAULT '';
ALTER TABLE owner_bot_knowledge ADD COLUMN IF NOT EXISTS instructions TEXT NOT NULL DEFAULT '';
ALTER TABLE owner_bot_knowledge ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
INSERT INTO owner_bot_knowledge(id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- Marca como demo el candidato más completo, priorizando slug demo y nombre Negocio Demo.
WITH candidate AS (
  SELECT id FROM businesses
  WHERE lower(trim(slug)) IN ('demo','calcetinfixs')
     OR lower(trim(name)) IN ('negocio demo','calcetinfixs')
     OR lower(COALESCE(description,'')) LIKE '%chat principal de demostración%'
  ORDER BY
    (CASE WHEN lower(trim(slug))='demo' THEN 100 ELSE 0 END +
     CASE WHEN lower(trim(name))='negocio demo' THEN 50 ELSE 0 END +
     CASE WHEN NULLIF(trim(description),'') IS NOT NULL THEN 5 ELSE 0 END +
     CASE WHEN NULLIF(trim(products_services),'') IS NOT NULL THEN 5 ELSE 0 END +
     CASE WHEN NULLIF(trim(hours),'') IS NOT NULL THEN 3 ELSE 0 END +
     CASE WHEN NULLIF(trim(address),'') IS NOT NULL THEN 2 ELSE 0 END +
     CASE WHEN NULLIF(trim(human_contact),'') IS NOT NULL THEN 2 ELSE 0 END +
     CASE WHEN NULLIF(trim(prices),'') IS NOT NULL THEN 2 ELSE 0 END) DESC,
    created_at ASC
  LIMIT 1
)
UPDATE businesses SET is_demo = (id = (SELECT id FROM candidate)), updated_at = NOW()
;

CREATE UNIQUE INDEX IF NOT EXISTS businesses_single_demo_idx
  ON businesses (is_demo) WHERE is_demo = TRUE;
COMMIT;

-- Verificación: debe devolver exactamente el registro marcado como demo.
SELECT id, slug, name, is_demo, description, products_services, prices, hours, address,
       payment_methods, human_contact, objective, tone, phone_number_id
FROM businesses WHERE is_demo = TRUE;
SELECT * FROM owner_bot_knowledge WHERE id = 1;
