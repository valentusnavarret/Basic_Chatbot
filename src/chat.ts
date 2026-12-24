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

const DEMO_MENU = [
  { id: "demo_services", title: "1️⃣ Servicios y Precios" },
  { id: "demo_request", title: "2️⃣ Solicitar un Servicio" },
  { id: "demo_advisor", title: "3️⃣ Atención Profesional" }
];
const SERVICES_MENU = [
  { id: "demo_request", title: "2️⃣ Solicitar un Servicio" },
  { id: "demo_advisor", title: "3️⃣ Atención Profesional" },
  { id: "demo_home", title: "0️⃣ Volver al inicio" }
];
function isDemoBusiness(b: { is_demo?: boolean; slug: string }) {
  return b.is_demo === true || ["demo", "calcetinfixs"].includes(b.slug.toLowerCase());
}
function assistantRequestedServiceDetails(history: ChatMessage[]) {
  const lastAssistant = [...history].reverse().find(message => message.role === "assistant");
  if (!lastAssistant) return false;
  const message = normalize(lastAssistant.content);
  return message.includes("que servicio te interesa") && message.includes("a que se dedica tu negocio");
}
function demoWelcome(name: string) {
  return `¡Hola! 👋 Qué gusto saludarte. Bienvenido a *${name}* ✨\n\nAyudamos a negocios y emprendimientos a crecer, ahorrar tiempo y vender más mediante soluciones digitales a medida: *Chatbots con IA, Páginas Web y Sistemas de Gestión*. 🚀\n\n¿Cómo te gustaría continuar hoy? Elegí una opción:`;
}

function isDemoBusiness(b: { is_demo?: boolean; slug: string }) {
  return b.is_demo === true || ["demo", "calcetinfixs"].includes(b.slug.toLowerCase());
}
function isGreeting(text: string) {
  return /^(hola|holaa+|buenas|buen dia|buenos dias|buenas tardes|buenas noches|hey|que tal|como va|iniciar|menu|inicio)[!?. ]*$/i.test(normalize(text));
}
async function saveDemoTurn(businessId: string, customerId: string, channel: "web" | "whatsapp", old: ChatMessage[], text: string, reply: string, handoff = false) {
  const updated = [...old, { role: "user" as const, content: text }, { role: "assistant" as const, content: reply }].slice(-24);
  await query(`INSERT INTO conversations (business_id,customer_id,channel,messages,human_handoff) VALUES ($1,$2,$3,$4::jsonb,$5)
    ON CONFLICT (business_id,channel,customer_id) DO UPDATE SET messages=EXCLUDED.messages,human_handoff=EXCLUDED.human_handoff,updated_at=NOW()`,
    [businessId, customerId, channel, JSON.stringify(updated), handoff]);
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

  // Negocio Demo funciona con un menú determinista compartido por web y WhatsApp.
  if (isDemoBusiness(business)) {
    const rawCommand = text.trim();
    const plain = normalize(rawCommand);
    const command = rawCommand.startsWith("demo_") ? rawCommand :
      /^(1|1️⃣|servicios y precios|servicios|precios)$/i.test(plain) || /\b(precio|precios|cuanto|cuesta|sale|valor|costo|cobran)\b/.test(plain) ? "demo_services" :
      /^(2|2️⃣|solicitar un servicio|solicitar servicio)$/i.test(plain) ? "demo_request" :
      /^(3|3️⃣|atencion profesional|hablar con asesor|asesor)$/i.test(plain) || /\b(asesor|asesora|persona|equipo|atencion profesional|problema|inconveniente)\b/.test(plain) ? "demo_advisor" :
      /^(0|0️⃣|inicio|menu|volver al inicio)$/i.test(plain) ? "demo_home" : rawCommand;
    const menu = (reply: string, buttons = DEMO_MENU) => ({ reply, replies: [reply], handoff: false, interactiveButtons: buttons });
    if (handoff) return { reply: channel === "whatsapp" ? "" : "Esta conversación está siendo atendida por nuestro equipo.", replies: [], handoff: true };

    if (isGreeting(command) || ["demo_home", "demo_back"].includes(command)) {
      const reply = demoWelcome(business.name);
      await saveDemoTurn(business.id, customerId, channel, old, command, reply);
      return menu(reply);
    }

    if (command === "demo_services") {
      const configuredServices = business.products_services?.trim();
      const configuredPrices = business.prices?.trim();
      const services = configuredServices || "🤖 *Chatbots Inteligentes*\nAtención automática en WhatsApp y canales digitales con información de tu negocio.\n\n🌐 *Páginas Web Profesionales*\nSitios modernos y adaptados a celulares para presentar tu marca.\n\n📊 *Programas de Gestión Empresarial*\nHerramientas para organizar ventas, stock y administración.";
      const prices = configuredPrices ? `\n\n↳ *Valores de referencia:* ${configuredPrices}` : "\n\nLos valores se informan según las características de cada proyecto.";
      const reply = `*💎 Nuestros Servicios y Valores*\n\nCreamos herramientas pensadas para facilitar tu día a día. Estas son nuestras soluciones principales:\n\n${services}${prices}\n\n_💡 Los valores pueden variar según lo que tu proyecto necesite._\n\n¿Qué deseas hacer ahora?`;
      await saveDemoTurn(business.id, customerId, channel, old, command, reply);
      return menu(reply, SERVICES_MENU);
    }

    if (command === "demo_request") {
      const reply = "*📝 ¡Excelente elección! Vamos a darle forma a tu proyecto.*\n\nPara que nuestro equipo pueda evaluar tu solicitud, contanos en *un solo mensaje*:\n\n🔹 *¿Qué servicio te interesa?* (Chatbot, Web o Sistema de Gestión)\n🔹 *¿A qué se dedica tu negocio?*\n🔹 *¿Qué te gustaría lograr o resolver?*\n\n_Te leemos aquí abajo 👇_";
      await saveDemoTurn(business.id, customerId, channel, old, command, reply);
      return { reply, replies: [reply], handoff: false };
    }

    if (assistantRequestedServiceDetails(old)) {
      const reply = "¡Muchas gracias por compartirnos los detalles! 🙌✨\n\n🔔 *SOLICITUD DE SERVICIO — Derivando con un especialista...*\n\nRegistramos tu solicitud. Un asesor de *Calcetin Fixs* continuará esta conversación para revisar tu idea y orientarte sobre los próximos pasos.";
      await registerLead(business.id, customerId, `Solicitud de servicio: ${rawCommand}. Canal: ${channel}`);
      await saveDemoTurn(business.id, customerId, channel, old, rawCommand, reply, true);
      return { reply, replies: [reply], handoff: true };
    }

    if (command === "demo_advisor") {
      const reply = "*👨‍💻 Conectando con Atención Profesional*\n\n¡Con gusto te ayudamos! Ya sea que tengas una duda puntual, necesites asesoramiento o quieras reportar un inconveniente, estamos para ayudarte. 🤝\n\n🔔 *ATENCIÓN PROFESIONAL — Derivando con un asesor...*\n\nUn integrante de nuestro equipo continuará esta conversación. Mientras tanto, podés escribir tu consulta o contarnos el detalle del problema.";
      await registerLead(business.id, customerId, `Solicitó atención profesional desde el menú. Canal: ${channel}`);
      await saveDemoTurn(business.id, customerId, channel, old, command, reply, true);
      return { reply, replies: [reply], handoff: true };
    }

    const fallback = "¡Ups! 😅 No logré reconocer esa opción.\n\nPara ayudarte rápido, por favor respondé con el *número* que corresponda:\n\n*1️⃣* Servicios y Precios\n*2️⃣* Solicitar un Servicio\n*3️⃣* Atención Profesional";
    await saveDemoTurn(business.id, customerId, channel, old, rawCommand, fallback);
    return menu(fallback);
  }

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

  const reply = await answer(business, old, text);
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
