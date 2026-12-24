-- Guarda el nombre visible solicitado por el chatbot para identificar al cliente en la bandeja.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS customer_name TEXT;
