import { query } from "./db";
import { getBusinessBySlug } from "./businesses";
import { answer } from "./assistant";
import { ChatMessage } from "./types";

function normalize(text: string) {
  return text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[¿?¡!.,;:]/g, " ").replace(/\s+/g, " ").trim();
}

/** Detecta intención de compra explícita, incluso cuando se expresa en varios mensajes. */
function hasCommercialIntent(messages: ChatMessage[], currentText: string) {
  const previousCustomerText = messages
    .filter(message => message.role === "user")
    .slice(-6)
    .map(message => message.content)
    .join(" ");
  const current = normalize(currentText);
  const context = normalize(previousCustomerText);

  const explicitIntent = [
    /\b(quiero|quisiera|deseo|me gustaria|estoy interesado en|estoy interesada en|me interesa|me interesaba|me interesaria)\b.{0,90}\b(comprar|contratar|adquirir|reservar|encargar|pedir|sumarme|tener|implementar|instalar)\b/,
    /\b(comprar|contratar|adquirir|reservar|encargar)\b.{0,90}\b(chatbot|chat bot|bot|servicio|producto|plan|sistema|solucion|asistente|automatizacion)\b/,
    /\b(como|donde)\s+(puedo|podria|hago)\b.{0,100}\b(comprar|contratar|adquirir|reservar|encargar|empezar|comenzar|tenerlo|conseguirlo)\b/,
    /\b(quiero|necesito|quisiera)\b.{0,70}\b(un|una|el|la|este|esta)?\s*(presupuesto|cotizacion|propuesta comercial)\b/,
    /\b(quiero que me contacten|pueden contactarme|contactenme|quiero avanzar|quiero contratarlo|quiero comprarlo)\b/
  ].some(pattern => pattern.test(current));

  const pricingIntent = /\b(precio|precios|cuanto cuesta|cuanto sale|cuanto val(e|en)|costo|costos|planes|tarifas)\b/.test(current);
  const productContext = /\b(chatbot|chat bot|bot|servicio|producto|plan|sistema|asistente|automatizacion|negocio|empresa)\b/.test(`${context} ${current}`);
  const priorPurchaseInterest = /\b(comprar|contratar|adquirir|me interesa|me interesaba|interesado|interesada|quiero un chatbot|quiero un bot)\b/.test(context);
  const followUpToPurchase = /\b(como podria hacerlo|como puedo hacerlo|que tengo que hacer|como sigo|como avanzamos|quiero avanzar|me pasas los pasos|cuales son los pasos|como lo contrato|como lo compro)\b/.test(current);

  return explicitIntent || (pricingIntent && productContext) || (priorPurchaseInterest && productContext && followUpToPurchase);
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

export async function chat(slug: string, customerId: string, text: string) {
  const business = await getBusinessBySlug(slug);
  if (!business) throw new Error("No encontramos un negocio activo con ese identificador.");

  const result = await query<{ messages: ChatMessage[]; human_handoff: boolean }>(
    "SELECT messages, human_handoff FROM conversations WHERE business_id=$1 AND customer_id=$2",
    [business.id, customerId]
  );
  const old = result.rows[0]?.messages || [];
  const handoff = result.rows[0]?.human_handoff || false;

  // Se evalúa la intención antes de separar el flujo IA/asesor: también captura oportunidades
  // mientras una persona está atendiendo y permite interpretar mensajes en contexto.
  if (hasCommercialIntent(old, text)) {
    await registerLead(business.id, customerId, text);
  }

  if (handoff) {
    const updated = [...old, { role: "user" as const, content: text }].slice(-24);
    await query(
      `UPDATE conversations SET messages=$3::jsonb,updated_at=NOW()
       WHERE business_id=$1 AND customer_id=$2`,
      [business.id, customerId, JSON.stringify(updated)]
    );
    return { reply: "Tu mensaje fue enviado al equipo. Te responderán por este chat en cuanto estén disponibles.", handoff: true };
  }

  if (requestsHuman(text)) {
    const updated = [...old, { role: "user" as const, content: text }, { role: "assistant" as const, content: "Solicitud derivada a atención humana." }].slice(-24);
    await query(
      `INSERT INTO conversations (business_id, customer_id, messages, human_handoff)
       VALUES ($1,$2,$3::jsonb,TRUE)
       ON CONFLICT (business_id,customer_id) DO UPDATE SET messages=EXCLUDED.messages,human_handoff=TRUE,updated_at=NOW()`,
      [business.id, customerId, JSON.stringify(updated)]
    );
    return { reply: `¡Por supuesto! Registré tu solicitud para atención humana. Podés contactar al equipo mediante: ${business.human_contact || "el canal oficial del negocio"}.`, handoff: true };
  }

  const reply = await answer(business, old, text);
  const updated = [...old, { role: "user" as const, content: text }, { role: "assistant" as const, content: reply }].slice(-24);
  await query(
    `INSERT INTO conversations (business_id,customer_id,messages)
     VALUES ($1,$2,$3::jsonb)
     ON CONFLICT (business_id,customer_id) DO UPDATE SET messages=EXCLUDED.messages,updated_at=NOW()`,
    [business.id, customerId, JSON.stringify(updated)]
  );
  return { reply, handoff: false };
}
