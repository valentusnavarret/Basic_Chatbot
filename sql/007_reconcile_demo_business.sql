-- Reconciliación segura del registro Negocio Demo. No elimina ni modifica conversaciones/leads.
BEGIN;
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT FALSE;

-- Marca como demo el registro ya existente, incluso si fue creado con un slug distinto.
WITH candidate AS (
  SELECT id FROM businesses
  WHERE lower(trim(slug)) IN ('demo','calcetinfixs')
     OR lower(trim(name)) = 'negocio demo'
     OR lower(trim(name)) = 'calcetinfixs'
     OR lower(COALESCE(description,'')) LIKE '%chat principal de demostración%'
  ORDER BY CASE WHEN lower(trim(slug))='demo' THEN 0
                WHEN lower(trim(name))='negocio demo' THEN 1
                WHEN lower(trim(slug))='calcetinfixs' THEN 2 ELSE 3 END,
           created_at ASC
  LIMIT 1
)
UPDATE businesses SET is_demo=TRUE, updated_at=NOW()
WHERE id=(SELECT id FROM candidate);

-- Si había más de un registro marcado por una ejecución manual anterior,
-- conservar el primero y no borrar los demás registros.
WITH ranked AS (
  SELECT id, row_number() OVER (ORDER BY created_at ASC, id ASC) AS rn
  FROM businesses WHERE is_demo=TRUE
)
UPDATE businesses b SET is_demo=FALSE
FROM ranked r WHERE b.id=r.id AND r.rn>1;

CREATE UNIQUE INDEX IF NOT EXISTS businesses_single_demo_idx
  ON businesses (is_demo) WHERE is_demo=TRUE;
COMMIT;

SELECT id, slug, name, is_demo, category, description, products_services, prices, hours,
       address, payment_methods, human_contact, objective, tone, phone_number_id
FROM businesses WHERE is_demo=TRUE;
