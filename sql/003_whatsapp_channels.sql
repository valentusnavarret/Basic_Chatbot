-- Separar conversaciones web y WhatsApp para que nunca compartan historial.
-- Ejecutar una sola vez en Supabase SQL Editor después de 002_production_mvp.sql.
ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'web';

ALTER TABLE conversations
  DROP CONSTRAINT IF EXISTS conversations_business_id_customer_id_key;

CREATE UNIQUE INDEX IF NOT EXISTS uq_conversations_business_channel_customer
  ON conversations (business_id, channel, customer_id);

CREATE INDEX IF NOT EXISTS idx_conversations_channel_updated
  ON conversations (channel, updated_at DESC);

ALTER TABLE conversations
  ADD CONSTRAINT conversations_channel_check
  CHECK (channel IN ('web', 'whatsapp'));
