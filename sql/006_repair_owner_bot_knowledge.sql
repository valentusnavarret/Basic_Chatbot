-- Reparación idempotente: completa columnas faltantes si owner_bot_knowledge
-- ya existía con una estructura anterior. No elimina ni sobrescribe datos.
BEGIN;
CREATE TABLE IF NOT EXISTS owner_bot_knowledge (
  id SMALLINT PRIMARY KEY CHECK (id = 1),
  company TEXT NOT NULL DEFAULT '',
  services TEXT NOT NULL DEFAULT '',
  prices TEXT NOT NULL DEFAULT '',
  faq TEXT NOT NULL DEFAULT '',
  contact TEXT NOT NULL DEFAULT '',
  policies TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE owner_bot_knowledge ADD COLUMN IF NOT EXISTS company TEXT NOT NULL DEFAULT '';
ALTER TABLE owner_bot_knowledge ADD COLUMN IF NOT EXISTS services TEXT NOT NULL DEFAULT '';
ALTER TABLE owner_bot_knowledge ADD COLUMN IF NOT EXISTS prices TEXT NOT NULL DEFAULT '';
ALTER TABLE owner_bot_knowledge ADD COLUMN IF NOT EXISTS faq TEXT NOT NULL DEFAULT '';
ALTER TABLE owner_bot_knowledge ADD COLUMN IF NOT EXISTS contact TEXT NOT NULL DEFAULT '';
ALTER TABLE owner_bot_knowledge ADD COLUMN IF NOT EXISTS policies TEXT NOT NULL DEFAULT '';
ALTER TABLE owner_bot_knowledge ADD COLUMN IF NOT EXISTS instructions TEXT NOT NULL DEFAULT '';
ALTER TABLE owner_bot_knowledge ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
COMMIT;

SELECT column_name, data_type
FROM information_schema.columns
WHERE table_schema = current_schema() AND table_name = 'owner_bot_knowledge'
ORDER BY ordinal_position;
