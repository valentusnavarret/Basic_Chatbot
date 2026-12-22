import { query } from "./db";
import { getBusinessBySlug } from "./businesses";
import { answer, classifyCommercialIntent } from "./assistant";
import { ChatMessage } from "./types";

function normalize(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
}

async function registerLead(businessId: string, customerId: string, need: string) {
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
    /\bquiero hablar con (un |una )?(asesor|asesora|persona|alguien|humano|humana)\b/,
    /\bnecesito hablar con (un |una )?(asesor|asesora|persona|alguien|humano|humana)\b/,
    /\bme podes pasar con\b/, /\bpasame con\b/, /\bderivame\b/,
    /\bcomunicarme con (un |una )?(asesor|asesora|persona|alguien)\b/,
    /\bquiero un asesor\b/, /\bquiero una persona\b/,
    /\bquiero que me atienda una persona\b/, /\bllamar a alguien\b/
  ].some(pattern => pattern.test(message));
}

function assistantPreviouslyAskedPermission(history: ChatMessage[]): boolean {
  const lastAssistant = [...history].reverse().find(message => message.role === "assistant");
  if (!lastAssistant) return false;
  const message = normalize(lastAssistant.content);
  const mentionsHuman = /\b(asesor|asesora|equipo|persona|atencion humana)\b/.test(message);
  const asksPermission = /\b(queres|te gustaria|autorizas|das tu permiso|puedo registrar|puedo derivar|deseas|aceptas)\b/.test(message);
  return mentionsHuman && asksPermission;
}

function explicitlyAcceptsHandoff(text: string): boolean {
  const message = normalize(text).replace(/[.!¡?¿,]/g, " ").replace(/\s+/g, " ").trim();
  if (/\b(no|ahora no|prefiero que no|no gracias|no quiero|no autorizo)\b/.test(message)) return false;
  return /^(si|si por favor|si gracias|dale|de acuerdo|por supuesto|claro|ok|okay|bueno|acepto|autorizo|me parece bien|perfecto|hagamoslo)(\s|$)/.test(message);
}

function leadSummary(history: ChatMessage[], currentText: string): string {
  const details = [...history, { role: "user" as const, content: currentText }]
    .filter(message => message.role === "user")
    .slice(-10)
    .map(message => message.content.trim())
    .filter(Boolean);
  return `[Cliente autorizó derivación] ${details.join(" | ")}`.slice(0, 4000);
}

async function saveHandoff(businessId: string, customerId: string, channel: "web" | "whatsapp", old: ChatMessage[], text: string, businessContact: string) {
  const updated = [...old, { role: "user" as const, content: text }, { role: "assistant" as const, content: "El cliente autorizó la derivación a atención humana." }].slice(-24);
  await query(
    `INSERT INTO conversations (business_id, customer_id, channel, messages, human_handoff)
     VALUES ($1,$2,$3,$4::jsonb,TRUE)
     ON CONFLICT (business_id,channel,customer_id)
     DO UPDATE SET messages=EXCLUDED.messages,human_handoff=TRUE,updated_at=NOW()`,
    [businessId, customerId, channel, JSON.stringify(updated)]
  );
  return {
    reply: channel === "whatsapp"
      ? "Gracias. Registré tu autorización y tu consulta quedó derivada a atención humana."
      : `Gracias. Registré tu autorización y tu consulta quedó derivada a atención humana. El equipo también está disponible mediante: ${businessContact || "el canal oficial del negocio"}.`,
    handoff: true
  };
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

  if (handoff) {
    const updated = [...old, { role: "user" as const, content: text }].slice(-24);
    await query(
      `UPDATE conversations SET messages=$3::jsonb,updated_at=NOW()
       WHERE business_id=$1 AND customer_id=$2 AND channel=$4`,
      [business.id, customerId, JSON.stringify(updated), channel]
    );
    return { reply: channel === "whatsapp" ? "" : "Tu mensaje fue enviado al equipo. Te responderán por este chat en cuanto estén disponibles.", handoff: true };
  }

  // Una solicitud directa de hablar con una persona constituye autorización explícita.
  if (requestsHuman(text)) {
    await registerLead(business.id, customerId, leadSummary(old, text));
    return saveHandoff(business.id, customerId, channel, old, text, business.human_contact);
  }

  // Un “sí” solo autoriza la derivación si el turno anterior del bot pidió permiso explícitamente.
  if (assistantPreviouslyAskedPermission(old) && explicitlyAcceptsHandoff(text)) {
    await registerLead(business.id, customerId, leadSummary(old, text));
    return saveHandoff(business.id, customerId, channel, old, text, business.human_contact);
  }

  const commercial = await classifyCommercialIntent(old, text);
  const reply = await answer(business, old, text, commercial.level);
  const updated = [...old, { role: "user" as const, content: text }, { role: "assistant" as const, content: reply }].slice(-24);
  await query(
    `INSERT INTO conversations (business_id,customer_id,channel,messages)
     VALUES ($1,$2,$3,$4::jsonb)
     ON CONFLICT (business_id,channel,customer_id) DO UPDATE SET messages=EXCLUDED.messages,updated_at=NOW()`,
    [business.id, customerId, channel, JSON.stringify(updated)]
  );
  return { reply, handoff: false };
}
