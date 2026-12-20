import { query } from "./db";
import { getBusinessBySlug } from "./businesses";
import { answer } from "./assistant";
import { ChatMessage } from "./types";

function normalize(text: string) {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[¿?¡!.,;:]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function requestsHuman(text: string) {
  const message = normalize(text);

  const patterns = [
    /\b(humano|humana)\b/,
    /\b(persona|asesor|asesora|representante|operador|operadora|agente)\b/,
    /\bhablar con\b/,
    /\bcomunicarme con\b/,
    /\bcontactar con\b/,
    /\bquiero que me atiendan\b/,
    /\bnecesito ayuda de alguien\b/,
    /\bquiero hablar con alguien\b/,
    /\bquiero un asesor\b/,
    /\bpasame con\b/,
    /\bderivame\b/,
    /\batencion al cliente\b/
  ];

  return patterns.some(pattern => pattern.test(message));
}

export async function chat(
  slug: string,
  customerId: string,
  text: string
) {
  const business = await getBusinessBySlug(slug);

  if (!business) {
    throw new Error(
      "No encontramos un negocio activo con ese identificador."
    );
  }

  const result = await query<{
    messages: ChatMessage[];
    human_handoff: boolean;
  }>(
    `SELECT messages, human_handoff
     FROM conversations
     WHERE business_id=$1 AND customer_id=$2`,
    [business.id, customerId]
  );

  const old = result.rows[0]?.messages || [];
  const handoff = result.rows[0]?.human_handoff || false;

  // Si ya está derivada, no vuelve a responder automáticamente.
  if (handoff) {
    return {
      reply: "Tu conversación está derivada a una persona del equipo. Pronto podrán continuar la atención por el canal correspondiente.",
      handoff: true
    };
  }

  // Detectar solicitud de atención humana.
  if (requestsHuman(text)) {
    const updated = [
      ...old,
      { role: "user" as const, content: text }
    ].slice(-24);

    await query(
      `INSERT INTO conversations
       (business_id, customer_id, messages, human_handoff)
       VALUES ($1, $2, $3::jsonb, TRUE)
       ON CONFLICT (business_id, customer_id)
       DO UPDATE SET
         messages = EXCLUDED.messages,
         human_handoff = TRUE,
         updated_at = NOW()`,
      [
        business.id,
        customerId,
        JSON.stringify(updated)
      ]
    );

    // Registrar el potencial cliente.
    await query(
      `INSERT INTO leads
       (business_id, customer_id, need)
       VALUES ($1, $2, $3)`,
      [
        business.id,
        customerId,
        text
      ]
    );

    return {
      reply: `¡Por supuesto! He registrado tu solicitud de atención humana. Podés contactar al equipo mediante: ${
        business.human_contact || "el canal oficial del negocio"
      }.`,
      handoff: true
    };
  }

  // Respuesta automática mediante IA.
  const reply = await answer(business, old, text);

  const updated = [
    ...old,
    { role: "user" as const, content: text },
    { role: "assistant" as const, content: reply }
  ].slice(-24);

  await query(
    `INSERT INTO conversations
     (business_id, customer_id, messages)
     VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (business_id, customer_id)
     DO UPDATE SET
       messages = EXCLUDED.messages,
       updated_at = NOW()`,
    [
      business.id,
      customerId,
      JSON.stringify(updated)
    ]
  );

  return {
    reply,
    handoff: false
  };
}