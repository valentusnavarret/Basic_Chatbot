-- Ejecutar una sola vez en Supabase SQL Editor después de las migraciones 001–003.
-- Tabla independiente: no comparte registros ni campos con businesses.
CREATE TABLE IF NOT EXISTS owner_bot_knowledge (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  sections JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO owner_bot_knowledge (id, sections)
VALUES (1, '{}'::jsonb)
ON CONFLICT (id) DO NOTHING;
