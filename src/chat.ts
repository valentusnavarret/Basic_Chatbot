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

const DEMO_MENU_TEXT = "\n\n*1* Servicios y Precios\n*2* Solicitar un Servicio\n*3* Atención Humana\n\n_Respondé con el número de la opción._";
const SERVICES_MENU_TEXT = "\n\n*2* Solicitar un Servicio\n*3* Atención Humana\n*0* Volver al inicio";
function isDemoBusiness(b: { is_demo?: boolean; slug: string }) {
  return b.is_demo === true || ["demo", "calcetinfixs", "calcetinfixs-system"].includes(b.slug.toLowerCase());
}
function assistantRequestedServiceType(history: ChatMessage[]) {
  const lastAssistant = [...history].reverse().find(message => message.role === "assistant");
  return !!lastAssistant && normalize(lastAssistant.content).includes("elegi el tipo de servicio");
}
function selectedServiceType(history: ChatMessage[]): string | null {
  const lastAssistant = [...history].reverse().find(message => message.role === "assistant");
  const content = normalize(lastAssistant?.content || "");
  const match = content.match(/servicio seleccionado:\s*\*?(chatbots|paginas web|sistemas de gestion|servicios personalizados o extra)/);
  return match ? match[1] : null;
}
function assistantRequestedServiceDetails(history: ChatMessage[]) {
  const lastAssistant = [...history].reverse().find(message => message.role === "assistant");
  if (!lastAssistant) return false;
  // El texto del prompt contiene formato Markdown (*un solo mensaje*). Quitamos
  // esos caracteres antes de detectar el estado, para que el siguiente mensaje
  // del cliente se tome siempre como descripción libre del proyecto.
  const content = normalize(lastAssistant.content).replace(/[*_`~]/g, "").replace(/\s+/g, " ");
  return content.includes("contanos en un solo mensaje") && content.includes("servicio seleccionado:");
}
function serviceDetailsPrompt(type: string) {
  const common = "\n\n🔹 ¿A qué se dedica tu negocio o qué uso tendría el proyecto?\n🔹 ¿Qué te gustaría lograr o resolver?";
  const examples: Record<string, string> = {
    "chatbots": "🔹 ¿Qué canales querés atender (WhatsApp, web u otros) y qué consultas debería resolver el chatbot?" + common,
    "paginas web": "🔹 ¿Qué tipo de página necesitás (institucional, tienda online, catálogo u otra) y qué secciones te gustaría incluir?" + common,
    "sistemas de gestion": "🔹 ¿Qué necesitás administrar (ventas, stock, inventario, clientes u otros procesos) y quiénes lo usarían?" + common,
    "servicios personalizados o extra": "🔹 ¿Qué tipo de desarrollo especial necesitás (app, juego, programa, sistema u otro) y qué funciones principales debería tener?" + common
  };
  return `*📝 ¡Excelente! Vamos a conocer un poco más sobre tu proyecto.*\n\nServicio seleccionado: *${type}*\n\nPara que nuestro equipo pueda evaluar tu solicitud, contanos en *un solo mensaje*:\n\n${examples[type]}\n\n_Te leemos aquí abajo 👇_`;
}
function demoWelcome(name: string) {
  return `¡Hola${name ? `, *${name}*` : ""}! 👋 Qué gusto saludarte. Bienvenido a *Calcetin Fixs* ✨\n\nAyudamos a negocios y emprendimientos a crecer, ahorrar tiempo y vender más mediante soluciones digitales a medida: *Chatbots con IA, Páginas Web y Sistemas de Gestión*. 🚀\n\n¿Cómo te gustaría continuar hoy? Elegí una opción:${DEMO_MENU_TEXT}`;
}

function isGreeting(text: string) {
  return /^(hola|holaa+|buenas|buen dia|buenos dias|buenas tardes|buenas noches|hey|que tal|como va|iniciar|menu|inicio)[!?. ]*$/i.test(normalize(text));
}
async function saveDemoTurn(businessId: string, customerId: string, channel: "web" | "whatsapp", old: ChatMessage[], text: string, reply: string, handoff = false, customerName: string | null = null) {
  const updated = [...old, { role: "user" as const, content: text }, { role: "assistant" as const, content: reply }].slice(-24);
  await query(`INSERT INTO conversations (business_id,customer_id,channel,messages,human_handoff,customer_name) VALUES ($1,$2,$3,$4::jsonb,$5,$6)
    ON CONFLICT (business_id,channel,customer_id) DO UPDATE SET messages=EXCLUDED.messages,human_handoff=EXCLUDED.human_handoff,customer_name=COALESCE(EXCLUDED.customer_name,conversations.customer_name),updated_at=NOW()`,
    [businessId, customerId, channel, JSON.stringify(updated), handoff, customerName]);
}

export async function chat(slug: string, customerId: string, text: string, channel: "web" | "whatsapp" = "web") {
  const business = await getBusinessBySlug(slug);
  if (!business) throw new Error("No encontramos un negocio activo con ese identificador.");

  const result = await query<{ messages: ChatMessage[]; human_handoff: boolean; customer_name: string | null }>(
    "SELECT messages, human_handoff, customer_name FROM conversations WHERE business_id=$1 AND customer_id=$2 AND channel=$3",
    [business.id, customerId, channel]
  );
  const old = result.rows[0]?.messages || [];
  const handoff = result.rows[0]?.human_handoff || false;
  const customerName = result.rows[0]?.customer_name?.trim() || null;

  // Negocio Demo funciona con un menú determinista compartido por web y WhatsApp.
  if (isDemoBusiness(business)) {
    const rawCommand = text.trim();
    const plain = normalize(rawCommand);
    // Después de solicitar los detalles, todo el siguiente mensaje se trata como descripción del proyecto,
    // no como una nueva opción de menú. Así se evita reiniciar el flujo por palabras como "app" o "juego".
    if (assistantRequestedServiceDetails(old) && !/^(0|0️⃣|menu|inicio|volver al inicio)$/i.test(plain)) {
      const type = selectedServiceType(old) || "servicios personalizados o extra";
      const label: Record<string, string> = {"chatbots":"Chatbots", "paginas web":"Páginas Web", "sistemas de gestion":"Sistemas de Gestión", "servicios personalizados o extra":"Servicios Personalizados o Extra"};
      const serviceLabel = label[type] || "Servicio";
      const reply = `¡Muchas gracias por compartirnos los detalles! 🙌✨\n\n🔔 *SOLICITUD DE SERVICIO — ${serviceLabel}*\n\nRegistramos tu solicitud. Un asesor de *Calcetin Fixs* continuará esta conversación para revisar tu idea y orientarte sobre los próximos pasos.`;
      await saveDemoTurn(business.id, customerId, channel, old, rawCommand, reply, true);
      return { reply, replies: [reply], handoff: true };
    }
    const command = rawCommand.startsWith("demo_") ? rawCommand :
      /^(1|1️⃣|servicios y precios|servicios|precios)$/i.test(plain) || /\b(precio|precios|cuanto|cuesta|sale|valor|costo|cobran)\b/.test(plain) ? "demo_services" :
      /^(2|2️⃣|solicitar un servicio|solicitar servicio)$/i.test(plain) ? "demo_request" :
      /^(3|3️⃣|atencion humana|atencion profesional|hablar con asesor|asesor)$/i.test(plain) || /\b(asesor|asesora|persona|equipo|atencion humana|atencion profesional|problema|inconveniente)\b/.test(plain) ? "demo_advisor" :
      /^(0|0️⃣|inicio|menu|volver al inicio)$/i.test(plain) ? "demo_home" : rawCommand;
    const menu = (reply: string) => ({ reply, replies: [reply], handoff: false });
    if (handoff) return { reply: channel === "whatsapp" ? "" : "Esta conversación está siendo atendida por nuestro equipo.", replies: [], handoff: true };

    // Pedimos el nombre una sola vez por conversación/cliente; también cubre chats antiguos sin nombre.
    const lastAssistantText = normalize([...old].reverse().find(message => message.role === "assistant")?.content || "");
    const waitingForName = lastAssistantText.includes("como te llamas") || lastAssistantText.includes("con que nombre podemos dirigirte");
    if (!customerName && waitingForName) {
      const enteredName = rawCommand.replace(/[^\p{L}\p{M} .'-]/gu, "").trim().replace(/\s+/g, " ");
      if (enteredName.length < 2 || enteredName.length > 60 || /^(1|2|3|menu|inicio|hola|buenas)$/i.test(enteredName)) {
        const retry = "¡Gracias! 😊 Para poder reconocerte, ¿podés decirme tu nombre?";
        await saveDemoTurn(business.id, customerId, channel, old, rawCommand, retry);
        return menu(retry);
      }
      const reply = demoWelcome(enteredName);
      await saveDemoTurn(business.id, customerId, channel, old, rawCommand, reply, false, enteredName);
      return menu(reply);
    }
    if (!customerName) {
      const reply = "¡Hola! 👋 Bienvenido/a a *Calcetin Fixs*. Antes de comenzar, ¿cómo te llamás? Así podemos reconocerte cuando vuelvas a escribirnos. 😊";
      await saveDemoTurn(business.id, customerId, channel, old, rawCommand, reply);
      return menu(reply);
    }

    if (assistantRequestedServiceType(old)) {
      if (/^(0|0️⃣|menu|inicio|volver al inicio)$/i.test(plain)) {
        const home = demoWelcome(customerName);
        await saveDemoTurn(business.id, customerId, channel, old, rawCommand, home);
        return menu(home);
      }
      const typeMap: Record<string, string> = {"1":"chatbots", "1️⃣":"chatbots", "2":"paginas web", "2️⃣":"paginas web", "3":"sistemas de gestion", "3️⃣":"sistemas de gestion", "4":"servicios personalizados o extra", "4️⃣":"servicios personalizados o extra"};
      const type = typeMap[plain];
      if (!type) {
        const retry = "No logré reconocer esa opción. Elegí el tipo de servicio respondiendo con 1, 2, 3 o 4:\n\n*1* Chatbots\n*2* Páginas Web\n*3* Sistemas de Gestión\n*4* Servicios Personalizados o Extra\n*0* Volver al inicio";
        await saveDemoTurn(business.id, customerId, channel, old, rawCommand, retry);
        return menu(retry);
      }
      const reply = serviceDetailsPrompt(type);
      await saveDemoTurn(business.id, customerId, channel, old, rawCommand, reply);
      return menu(reply);
    }

    if (isGreeting(command) || ["demo_home", "demo_back"].includes(command)) {
      const reply = demoWelcome(customerName);
      await saveDemoTurn(business.id, customerId, channel, old, command, reply);
      return menu(reply);
    }

    if (command === "demo_services") {
      const reply = `*💎 Nuestros Servicios y Valores*\n\n🤖 *Chatbots Inteligentes*\nAtención automática en WhatsApp y canales digitales.\n↳ _Desde:_ *$50.000 hasta $250.000*\n\n🌐 *Páginas Web Profesionales*\nSitios modernos, rápidos y adaptados a celulares.\n↳ _Desde:_ *$45.000 hasta $200.000*\n\n📊 *Sistemas de Gestión*\nHerramientas para organizar inventario, stock, ventas y administración.\n↳ _Desde:_ *$120.000 hasta $540.000*\n\n🧩 *Servicios Personalizados o Extra*\nAplicaciones móviles o de escritorio, juegos, programas y sistemas especiales.\n↳ _Precio:_ *A consultar*\n\n_💡 Los valores son rangos de referencia y pueden variar según el alcance del proyecto._\n\n¿Qué deseas hacer ahora?${SERVICES_MENU_TEXT}`;
      await saveDemoTurn(business.id, customerId, channel, old, command, reply);
      return menu(reply);
    }

    if (command === "demo_request" || command === "demo_custom") {
      const reply = "*📝 ¡Excelente elección! ¿Qué tipo de servicio te interesa?*\n\nElegí el tipo de servicio respondiendo con su número:\n\n*1* 🤖 Chatbots\n*2* 🌐 Páginas Web\n*3* 📊 Sistemas de Gestión\n*4* 🧩 Servicios Personalizados o Extra\n\nDespués te haremos unas preguntas breves para conocer tu proyecto.\n\n*0* Volver al inicio";
      await saveDemoTurn(business.id, customerId, channel, old, command, reply);
      return menu(reply);
    }

    if (command === "demo_advisor") {
      const reply = "*👨‍💻 Conectando con Atención Profesional*\n\n¡Con gusto te ayudamos! Ya sea que tengas una duda puntual, necesites asesoramiento o quieras reportar un inconveniente, estamos para ayudarte. 🤝\n\n🔔 *ATENCIÓN PROFESIONAL — Derivando con un asesor...*\n\nUn integrante de nuestro equipo continuará esta conversación. Mientras tanto, podés escribir tu consulta o contarnos el detalle del problema.";
      await saveDemoTurn(business.id, customerId, channel, old, command, reply, true);
      return { reply, replies: [reply], handoff: true };
    }

    const fallback = `¡Ups! 😅 No logré reconocer esa opción.\n\nPara ayudarte rápido, respondé con el número correspondiente:${DEMO_MENU_TEXT}`;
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
