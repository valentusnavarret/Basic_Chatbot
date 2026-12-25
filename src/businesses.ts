import { query } from "./db";
import { Business } from "./types";

export async function getBusinessBySlug(slug: string) {
  const normalized = String(slug || "").trim().toLowerCase();
  // El chatbot institucional usa siempre el registro interno calcetinfixs-system.
  // Los slugs históricos demo/calcetinfixs se mantienen como alias para el chat web.
  const target = ["demo", "calcetinfixs"].includes(normalized) ? "calcetinfixs-system" : normalized;
  const r = await query<Business>("SELECT * FROM businesses WHERE lower(trim(slug))=$1 AND active=true LIMIT 1", [target]);
  return r.rows[0] || null;
}
export async function getBusinessByPhoneNumberId(phoneId: string) {
  const configured = await query<{ phone_number_id: string }>("SELECT value AS phone_number_id FROM app_settings WHERE key='whatsapp_phone_number_id' AND value=$1 LIMIT 1", [phoneId]);
  if (!configured.rowCount) return null;
  const system = await query<Business>("SELECT * FROM businesses WHERE slug='calcetinfixs-system' AND active=true LIMIT 1");
  return system.rows[0] || null;
}
export async function getConfiguredWhatsAppPhoneNumberId() {
  const r = await query<{ value: string }>("SELECT value FROM app_settings WHERE key='whatsapp_phone_number_id' LIMIT 1");
  return r.rows[0]?.value || null;
}
export async function listBusinesses() {
  const r = await query<Business>("SELECT * FROM businesses WHERE COALESCE(is_demo,FALSE)=FALSE AND lower(trim(slug)) NOT IN ('demo','calcetinfixs') AND lower(trim(name)) <> 'negocio demo' AND slug <> 'calcetinfixs-system' ORDER BY created_at DESC");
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
