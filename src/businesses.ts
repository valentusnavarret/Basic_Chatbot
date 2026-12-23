import { query } from "./db";
import { Business } from "./types";

export async function getBusinessBySlug(slug: string) {
  const r = await query<Business>("SELECT * FROM businesses WHERE slug=$1 AND active=true LIMIT 1", [slug]);
  return r.rows[0] || null;
}
export async function getBusinessByPhoneNumberId(phoneId: string) {
  const r = await query<Business>("SELECT * FROM businesses WHERE phone_number_id=$1 AND active=true LIMIT 1", [phoneId]);
  return r.rows[0] || null;
}
export async function listBusinesses() {
  const r = await query<Business>("SELECT * FROM businesses WHERE COALESCE(is_demo,FALSE)=FALSE AND lower(trim(slug)) NOT IN ('demo','calcetinfixs') AND lower(trim(name)) <> 'negocio demo' ORDER BY created_at DESC");
  return r.rows;
}
export async function saveBusiness(input: Record<string, unknown>) {
  if (["demo", "calcetinfixs"].includes(String(input.slug || "").trim().toLowerCase()) || String(input.name || "").trim().toLowerCase() === "negocio demo") {
    throw new Error("Negocio Demo se administra exclusivamente desde Configuración de Negocio Demo.");
  }
  const fields = ["slug","name","category","description","products_services","prices","hours","address","payment_methods","human_contact","objective","tone","phone_number_id"];
  const values = fields.map(k => input[k] ?? null);
  const cols = fields.join(",");
  const placeholders = fields.map((_,i) => `$${i+1}`).join(",");
  const updates = fields.filter(k => k !== "slug").map(k => `${k}=EXCLUDED.${k}`).join(",");
  const sql = `INSERT INTO businesses (${cols}) VALUES (${placeholders}) ON CONFLICT (slug) DO UPDATE SET ${updates}, updated_at=NOW() RETURNING *`;
  const r = await query<Business>(sql, values);
  return r.rows[0];
}
