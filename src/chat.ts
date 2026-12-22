import { query } from "./db";
import { getBusinessBySlug } from "./businesses";
import { answer, classifyCommercialIntent } from "./assistant";
import { ChatMessage } from "./types";
import { splitIntoShortMessages } from "./message-format";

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
  // Solo expresiones inequívocas de solicitud directa; mencionar "asesor" en una pregunta
  // informativa no debe transferir por sí solo la conversación.
  return [
    /\b(quiero|quisiera|necesito|prefiero|deseo)\s+(hablar|comunicarme|contactarme|que me atienda)\s+(con\s+)?(un(a)?\s+)?(asesor|asesora|persona|alguien|humano|humana|representante|agente)\b/,
    /\b(pasame|derivame|transferime|comunicate)\s+(con\s+)?(un(a)?\s+)?(asesor|asesora|persona|alguien|humano|humana|agente)\b/,
    /\b(quiero|necesito)\s+atencion\s+humana\b/
  ].some(pattern => pattern.test(message));
}

function assistantOfferedHandoff(history: ChatMessage[]) {
  const lastAssistant = [...history].reverse().find(message => message.role === "assistant");
  if (!lastAssistant) return false;
  const message = normalize(lastAssistant.content);
  return /(asesor|asesora|especialista|equipo comercial|equipo humano|atencion humana|persona del equipo)/.test(message)
    && /(queres|quieres|te gustaria|te gustaria que|autorizas|estas de acuerdo|puedo registrar|puedo derivar|registro tu consulta|derivar tu consulta|contacte|contactar)/.test(message);
}

function customerAcceptedHandoff(text: string) {
  const message = normalize(text).replace(/[.!¡¿?]+/g, " ").trim();
  // Aceptación explícita y breve. No interpretar "claro, yo te aviso" como consentimiento.
  if (message.length > 40 || /\b(te aviso|yo te aviso|despues veo|mas adelante|lo pienso|todavia no)\b/.test(message)) return false;
  return /^(si|si por favor|si me gustaria|si me interesa|claro|claro que si|dale|dale por favor|de acuerdo|por supuesto|autorizo|te autorizo|esta bien|ok|okay|bueno si|si dale)$/.test(message);
}

function customerDeclinedHandoff(text: string) {
  const message = normalize(text).trim();
  return /^(no|no gracias|por ahora no|prefiero que no|no por el momento)(\b|$)/.test(message);
}

function splitAssistantMessages(reply: string): string[] {
  return splitIntoShortMessages(reply);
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

  // La aceptación solo activa la derivación si el asistente había ofrecido explícitamente
  // registrar/derivar la consulta en el turno inmediatamente anterior.
  if (!handoff && assistantOfferedHandoff(old) && customerAcceptedHandoff(text)) {
    await registerLead(business.id, customerId, `El cliente aceptó la derivación a atención humana. Mensaje: ${text}`);
    const confirmation = "Gracias. Tu consulta quedó registrada y derivada correctamente al equipo de atención humana.";
    const confirmationParts = splitIntoShortMessages(confirmation);
    const updated = [...old, { role: "user" as const, content: text }, ...confirmationParts.map(content => ({ role: "assistant" as const, content }))].slice(-24);
    await query(
      `INSERT INTO conversations (business_id, customer_id, channel, messages, human_handoff)
       VALUES ($1,$2,$3,$4::jsonb,TRUE)
       ON CONFLICT (business_id,channel,customer_id) DO UPDATE SET messages=EXCLUDED.messages,human_handoff=TRUE,updated_at=NOW()`,
      [business.id, customerId, channel, JSON.stringify(updated)]
    );
    return { reply: confirmationParts.join("\n\n"), replies: confirmationParts, handoff: true };
  }

  // Una negativa no activa la derivación; la IA puede continuar sin insistir.
  if (!handoff && assistantOfferedHandoff(old) && customerDeclinedHandoff(text)) {
    const reply = "No hay problema. Podemos seguir conversando por acá; si más adelante querés hablar con el equipo, solo avisame.";
    const replyParts = splitIntoShortMessages(reply);
    const updated = [...old, { role: "user" as const, content: text }, ...replyParts.map(content => ({ role: "assistant" as const, content }))].slice(-24);
    await query(
      `INSERT INTO conversations (business_id,customer_id,channel,messages)
       VALUES ($1,$2,$3,$4::jsonb)
       ON CONFLICT (business_id,channel,customer_id) DO UPDATE SET messages=EXCLUDED.messages,updated_at=NOW()`,
      [business.id, customerId, channel, JSON.stringify(updated)]
    );
    return { reply: replyParts.join("\n\n"), replies: replyParts, handoff: false };
  }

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
    await registerLead(business.id, customerId, `El cliente solicitó atención humana. Mensaje: ${text}`);
    const confirmation = "Claro. Tu solicitud quedó derivada a atención humana.";
    const confirmationParts = splitIntoShortMessages(confirmation);
    const updated = [...old, { role: "user" as const, content: text }, ...confirmationParts.map(content => ({ role: "assistant" as const, content }))].slice(-24);
    await query(
      `INSERT INTO conversations (business_id, customer_id, channel, messages, human_handoff)
       VALUES ($1,$2,$3,$4::jsonb,TRUE)
       ON CONFLICT (business_id,channel,customer_id) DO UPDATE SET messages=EXCLUDED.messages,human_handoff=TRUE,updated_at=NOW()`,
      [business.id, customerId, channel, JSON.stringify(updated)]
    );
    return { reply: confirmationParts.join("\n\n"), replies: confirmationParts, handoff: true };
  }

  let ownerKnowledge = "";
  // La ficha global de CalcetinFixs solo se incorpora al asistente propio; nunca a empresas clientes.
  if (/calcetin/i.test(business.name) || /calcetin[-_]?fixs/i.test(business.slug)) {
    const knowledge = await query<{ sections: Record<string, string> }>(
      "SELECT sections FROM owner_bot_knowledge WHERE id=1 LIMIT 1"
    );
    const sections = knowledge.rows[0]?.sections || {};
    ownerKnowledge = Object.entries(sections).filter(([, value]) => String(value || "").trim())
      .map(([key, value]) => `${key.toUpperCase()}:\n${value}`).join("\n\n");
  }
  const reply = await answer(business, old, text, ownerKnowledge);
  const replies = splitAssistantMessages(reply);
  const assistantMessages = (replies.length ? replies : ["No pude generar una respuesta en este momento. ¿Podés intentarlo nuevamente?"])
    .map(content => ({ role: "assistant" as const, content }));
  const updated = [...old, { role: "user" as const, content: text }, ...assistantMessages].slice(-24);
  await query(
    `INSERT INTO conversations (business_id,customer_id,channel,messages)
     VALUES ($1,$2,$3,$4::jsonb)
     ON CONFLICT (business_id,channel,customer_id) DO UPDATE SET messages=EXCLUDED.messages,updated_at=NOW()`,
    [business.id, customerId, channel, JSON.stringify(updated)]
  );
  return { reply: assistantMessages.map(message => message.content).join("\n\n"), replies: assistantMessages.map(message => message.content), handoff: false };
}
