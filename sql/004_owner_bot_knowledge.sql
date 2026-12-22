-- Ejecutar una sola vez en Supabase SQL Editor después de 003_whatsapp_channels.sql.
-- Tabla exclusiva para el conocimiento del chatbot de CalcetinFixs.
CREATE TABLE IF NOT EXISTS owner_bot_knowledge (
  owner_key TEXT PRIMARY KEY CHECK (owner_key = 'calcetinfixs'),
  content JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
