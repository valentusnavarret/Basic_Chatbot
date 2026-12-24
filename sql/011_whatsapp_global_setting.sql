CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Registro técnico interno para asociar las conversaciones del chatbot propio.
-- No aparece en la lista de Empresas y no contiene datos comerciales.
INSERT INTO businesses (slug, name, category, description, objective, tone, active)
VALUES ('calcetinfixs-system', 'Chatbot Calcetin Fixs', 'Sistema', '', 'Atención del chatbot principal', 'Amable y profesional', TRUE)
ON CONFLICT (slug) DO NOTHING;
