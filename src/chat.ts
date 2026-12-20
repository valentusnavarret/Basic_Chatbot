import { query } from "./db";
import { getBusinessBySlug } from "./businesses";
import { answer, classifyCommercialIntent } from "./assistant";
import { ChatMessage } from "./types";

function normalize(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
}

async function registerLead(businessId: string, customerId: string, need: string) {
  // Un solo registro activo por cliente y negocio; si el admin lo quitó, una nueva intención lo vuelve a crear.
  await query(
    `INSERT INTO leads (business_id,customer_id,need)
     SELECT $1,$2,$3
     WHERE NOT EXISTS (SELECT 1 FROM leads WHERE business_id=$1 AND customer_id=$2)`,
    [businessId, customerId, need]
  );
}

function requestsHuman(text: string) {
  const message = normalize(text);
  return [
    /\b(humano|humana|persona|asesor|asesora|representante|operador|operadora|agente)\b/,
    /\bhablar con\b/, /\bcomunicarme con\b/, /\bcontactar con\b/,
    /\bquiero que me atiendan\b/, /\bnecesito ayuda de alguien\b/,
    /\bquiero hablar con alguien\b/, /\bquiero un asesor\b/,
    /\bpasame con\b/, /\bderivame\b/, /\batencion al cliente\b/, /\bllamar a alguien\b/
  ].some(pattern => pattern.test(message));
}

export async function chat(slug: string, customerId: string, text: string, channel: "web" | "whatsapp" = "web") {
  const business = await getBusinessBySlug(slug);
  if (!business) throw new Error("No encontramos un negocio activo con ese identificador.");

  const result = await query<{ messages: ChatMessage[]; human_handoff: boolean }>(
    "SELECT messages, human_handoff FROM conversations WHERE business_id=$1 AND customer_id=$2 AND channel=$3",
    [business.id, customerId, channel]
  );
  const old = result.rows[0]?.messages || [];
  const handoff = result.rows[0]?.human_handoff || false;

  // La IA clasifica señales comerciales antes de separar el flujo IA/asesor.
  // Así también se captan oportunidades durante la atención humana.
  const commercial = await classifyCommercialIntent(old, text);
  if (commercial.level === "interested" || commercial.level === "high_intent") {
    const label = commercial.level === "high_intent" ? "Alta intención de compra" : "Interesado";
    await registerLead(business.id, customerId, `[${label}] ${commercial.reason} | Mensaje: ${text}`);
  }

  if (handoff) {
    const updated = [...old, { role: "user" as const, content: text }].slice(-24);
    await query(
      `UPDATE conversations SET messages=$3::jsonb,updated_at=NOW()
       WHERE business_id=$1 AND customer_id=$2 AND channel=$4`,
      [business.id, customerId, JSON.stringify(updated), channel]
    );
    return { reply: channel === "whatsapp" ? "" : "Tu mensaje fue enviado al equipo. Te responderán por este chat en cuanto estén disponibles.", handoff: true };
  }

  if (requestsHuman(text)) {
    const updated = [...old, { role: "user" as const, content: text }, { role: "assistant" as const, content: "Solicitud derivada a atención humana." }].slice(-24);
    await query(
      `INSERT INTO conversations (business_id, customer_id, channel, messages, human_handoff)
       VALUES ($1,$2,$3,$4::jsonb,TRUE)
       ON CONFLICT (business_id,channel,customer_id) DO UPDATE SET messages=EXCLUDED.messages,human_handoff=TRUE,updated_at=NOW()`,
      [business.id, customerId, channel, JSON.stringify(updated)]
    );
    return { reply: `¡Por supuesto! Registré tu solicitud para atención humana. Podés contactar al equipo mediante: ${business.human_contact || "el canal oficial del negocio"}.`, handoff: true };
  }

  const reply = await answer(business, old, text);
  const updated = [...old, { role: "user" as const, content: text }, { role: "assistant" as const, content: reply }].slice(-24);
  await query(
    `INSERT INTO conversations (business_id,customer_id,channel,messages)
     VALUES ($1,$2,$3,$4::jsonb)
     ON CONFLICT (business_id,channel,customer_id) DO UPDATE SET messages=EXCLUDED.messages,updated_at=NOW()`,
    [business.id, customerId, channel, JSON.stringify(updated)]
  );
  return { reply, handoff: false };
}
