import { query } from "./db";
import { getBusinessBySlug } from "./businesses";
import { answer } from "./assistant";
import { ChatMessage } from "./types";

export async function chat(slug: string, customerId: string, text: string) {
  const business = await getBusinessBySlug(slug);
  if (!business) throw new Error("No encontramos un negocio activo con ese identificador.");

  const result = await query<{messages: ChatMessage[]; human_handoff: boolean}>(
    "SELECT messages, human_handoff FROM conversations WHERE business_id=$1 AND customer_id=$2",
    [business.id, customerId]
  );
  const old = result.rows[0]?.messages || [];
  const handoff = result.rows[0]?.human_handoff || false;

  if (handoff) return { reply: "Esta conversación está derivada a una persona del equipo. Para reanudar la atención automática, contactá al negocio.", handoff: true };

  const normalized = text.toLowerCase().normalize("NFD").replace(/[\\u0300-\\u036f]/g, "");
  if (["asesor","persona","humano","hablar con alguien","hablar con una persona"].some(x => normalized.includes(x))) {
    await query(
      `INSERT INTO conversations (business_id,customer_id,messages,human_handoff)
       VALUES ($1,$2,$3::jsonb,true)
       ON CONFLICT (business_id,customer_id) DO UPDATE SET human_handoff=true, updated_at=NOW()`,
      [business.id, customerId, JSON.stringify([...old, {role:"user",content:text}])]
    );
    return { reply: `Por supuesto. La conversación queda marcada para atención humana. Contactá al equipo: ${business.human_contact || "consultá el canal oficial del negocio"}.`, handoff: true };
  }

  const reply = await answer(business, old, text);
  const updated = [...old, {role:"user" as const,content:text}, {role:"assistant" as const,content:reply}].slice(-24);
  await query(
    `INSERT INTO conversations (business_id,customer_id,messages)
     VALUES ($1,$2,$3::jsonb)
     ON CONFLICT (business_id,customer_id) DO UPDATE SET messages=EXCLUDED.messages, updated_at=NOW()`,
    [business.id, customerId, JSON.stringify(updated)]
  );
  return { reply, handoff: false };
}
