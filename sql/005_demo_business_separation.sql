-- Separa Negocio Demo de la lista y CRUD de empresas clientes.
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE businesses SET is_demo=TRUE
WHERE id=(SELECT id FROM businesses WHERE slug='demo' OR lower(name)='negocio demo' ORDER BY CASE WHEN slug='demo' THEN 0 ELSE 1 END LIMIT 1);
CREATE UNIQUE INDEX IF NOT EXISTS businesses_single_demo_idx ON businesses (is_demo) WHERE is_demo=TRUE;
