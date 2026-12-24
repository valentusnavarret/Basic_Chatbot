-- Nombre visible del cliente para la bandeja de conversaciones.
ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS customer_name TEXT;
