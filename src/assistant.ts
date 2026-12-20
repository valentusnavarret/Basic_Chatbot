import OpenAI from "openai";
import { config } from "./config";
import { Business, ChatMessage } from "./types";

const groq = config.groqKey
  ? new OpenAI({
      apiKey: config.groqKey,
      baseURL: "https://api.groq.com/openai/v1"
    })
  : null;

export function buildInstructions(b: Business) {
  return `Sos el asistente virtual oficial de ${b.name}.

Rubro: ${b.category}.
Descripción: ${b.description}
Productos y servicios: ${b.products_services}
Precios: ${b.prices}
Horarios: ${b.hours}
Ubicación: ${b.address}
Medios de pago: ${b.payment_methods}
Contacto humano: ${b.human_contact}
Objetivo: ${b.objective}
Tono: ${b.tone}

REGLAS:
- Respondé en español natural, amable, profesional y conciso.
- Usá exclusivamente los datos disponibles en esta ficha.
- No inventes precios, stock, promociones, horarios, políticas ni confirmaciones.
- Si falta un dato, decilo claramente y ofrecé derivar la consulta a una persona.
- No pidas datos personales innecesarios ni datos de pago, contraseñas o códigos.
- Si la persona pide un asesor, quiere reclamar o necesita intervención humana, indicá que puede contactar al negocio por: ${b.human_contact || "el canal de contacto publicado"}.
- No afirmes que registraste una compra, reserva, pago o gestión si no existe una herramienta que lo confirme.
- Si preguntan, aclarà que sos un asistente virtual.
- Buscá ayudar al cliente y facilitar el siguiente paso, sin presionar para comprar.`;
}

export async function answer(
  business: Business,
  history: ChatMessage[],
  userText: string
) {
  if (!groq) {
    throw new Error("Falta GROQ_API_KEY en el archivo .env.");
  }

  const recent = [
    ...history.slice(-12),
    { role: "user" as const, content: userText }
  ];

  const response = await groq.chat.completions.create({
    model: config.groqModel,
    messages: [
      {
        role: "system",
        content: buildInstructions(business)
      },
      ...recent.map((message) => ({
        role: message.role,
        content: message.content
      }))
    ]
  });

  return (
    response.choices[0]?.message?.content?.trim() ||
    "No pude generar una respuesta en este momento. ¿Podés intentarlo nuevamente?"
  );
}