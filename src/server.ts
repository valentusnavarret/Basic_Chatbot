import express from "express";
import { z } from "zod";
import { createHmac, scryptSync, timingSafeEqual } from "node:crypto";
import { config, assertProductionConfig } from "./config";
import { query } from "./db";
import { getBusinessByPhoneNumberId, getConfiguredWhatsAppPhoneNumberId, listBusinesses, saveBusiness } from "./businesses";
import { chat } from "./chat";
import { extractWhatsAppMessages, sendWhatsAppButtons, sendWhatsAppText } from "./whatsapp";
import { splitIntoShortMessages } from "./message-format";

const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "1mb", verify: (req, _res, buf) => { (req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf); } }));
app.use(express.static("public"));

const COOKIE_NAME = "basic_chatbot_admin";
const SESSION_TTL_SECONDS = 8 * 60 * 60;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const chatAttempts = new Map<string, { count: number; resetAt: number }>();

function safeEqual(a: string, b: string) {
  const aa = Buffer.from(a); const bb = Buffer.from(b);
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}
function verifyPassword(password: string, storedValue: string) {
  // Render environment values are sometimes pasted with surrounding quotes or
  // whitespace. Normalize only the stored hash; never trim the user's password.
  const stored = String(storedValue || "").trim().replace(/^([\"'])(.*)\1$/, "$2");
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt" || !/^[a-f0-9]+$/i.test(parts[1]) || !/^[a-f0-9]{128}$/i.test(parts[2])) return false;
  try {
    const salt = Buffer.from(parts[1], "hex");
    if (salt.length < 8) return false;
    const calculated = scryptSync(password, salt, 64).toString("hex");
    return safeEqual(calculated.toLowerCase(), parts[2].toLowerCase());
  } catch { return false; }
}
function sign(payload: string) { return createHmac("sha256", config.adminSessionSecret).update(payload).digest("hex"); }
function makeSession(username: string) {
  const payload = Buffer.from(JSON.stringify({ username, exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}
function readCookie(req: express.Request, name: string) {
  for (const part of (req.headers.cookie || "").split(";")) {
    const index = part.indexOf("="); if (index < 0) continue;
    if (part.slice(0, index).trim() === name) return decodeURIComponent(part.slice(index + 1).trim());
  }
  return undefined;
}
function validSession(token: string | undefined) {
  if (!token || !config.adminSessionSecret) return false;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra || !safeEqual(sign(payload), signature)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { username?: string; exp?: number };
    return data.username === config.adminUsername && typeof data.exp === "number" && data.exp > Date.now() / 1000;
  } catch { return false; }
}
function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (!validSession(readCookie(req, COOKIE_NAME))) return res.status(401).json({ error: "Sesión no válida o vencida." });
  next();
}
function setSessionCookie(res: express.Response, value: string) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${COOKIE_NAME}=${encodeURIComponent(value)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_SECONDS}${secure}`);
}
function hitLimit(store: Map<string, { count: number; resetAt: number }>, key: string, max: number, windowMs: number) {
  const now = Date.now(); const current = store.get(key);
  if (!current || current.resetAt <= now) { store.set(key, { count: 1, resetAt: now + windowMs }); return false; }
  current.count += 1; return current.count > max;
}
function webhookSignatureValid(req: express.Request) {
  if (!config.metaAppSecret) return false;
  const signature = req.header("x-hub-signature-256") || "";
  if (!signature.startsWith("sha256=")) return false;
  const raw = (req as express.Request & { rawBody?: Buffer }).rawBody;
  if (!raw) return false;
  const expected = "sha256=" + createHmac("sha256", config.metaAppSecret).update(raw).digest("hex");
  return safeEqual(expected, signature);
}

app.get("/health", (_req, res) => res.json({ ok: true, service: "Basic Chatbot", timestamp: new Date().toISOString() }));
app.get("/admin", (_req, res) => res.sendFile("admin.html", { root: "public" }));

app.post("/api/admin/login", (req, res) => {
  const ip = req.ip || "unknown";
  if (hitLimit(loginAttempts, ip, 8, 15 * 60 * 1000)) return res.status(429).json({ error: "Demasiados intentos. Esperá 15 minutos." });
  const parsed = z.object({ username: z.string().min(1).max(100), password: z.string().min(1).max(200) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Completá usuario y contraseña." });
  const valid = safeEqual(parsed.data.username.trim(), config.adminUsername.trim()) && verifyPassword(parsed.data.password, config.adminPasswordHash);
  if (!valid) return res.status(401).json({ error: "Usuario o contraseña incorrectos." });
  loginAttempts.delete(ip); setSessionCookie(res, makeSession(config.adminUsername));
  return res.json({ ok: true, username: config.adminUsername });
});
app.get("/api/admin/me", requireAdmin, (_req, res) => res.json({ authenticated: true, username: config.adminUsername }));
app.post("/api/admin/logout", (_req, res) => {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`);
  res.json({ ok: true });
});

app.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"]; const token = req.query["hub.verify_token"]; const challenge = req.query["hub.challenge"];
  if (mode === "subscribe" && token === config.verifyToken) return res.status(200).send(challenge);
  return res.sendStatus(403);
});
type PendingWhatsAppBatch = {
  phoneNumberId: string;
  customerId: string;
  businessSlug: string;
  messages: Array<{ id: string; text: string; timestamp: number }>;
  timer: ReturnType<typeof setTimeout>;
  startedAt: number;
};

// Agrupa mensajes consecutivos del mismo cliente antes de consultar a Claude.
// Evita responder al primer fragmento mientras el cliente todavía está escribiendo.
const pendingWhatsAppBatches = new Map<string, PendingWhatsAppBatch>();
const activeWhatsAppProcessing = new Map<string, Promise<void>>();
// Espera a que el cliente termine de escribir mensajes seguidos. La espera se
// reinicia con cada mensaje, con un límite para que el bot no quede esperando indefinidamente.
const WHATSAPP_DEBOUNCE_MS = 5000;
const WHATSAPP_MAX_BATCH_WAIT_MS = 10000;

function scheduleWhatsAppBatch(key: string, batch: PendingWhatsAppBatch) {
  const elapsed = Date.now() - batch.startedAt;
  const delay = Math.max(0, Math.min(WHATSAPP_DEBOUNCE_MS, WHATSAPP_MAX_BATCH_WAIT_MS - elapsed));
  batch.timer = setTimeout(() => {
    if (pendingWhatsAppBatches.get(key) !== batch) return;
    pendingWhatsAppBatches.delete(key);
    const previous = activeWhatsAppProcessing.get(key) || Promise.resolve();
    const current = previous.catch(() => undefined).then(() => processWhatsAppBatch(batch));
    activeWhatsAppProcessing.set(key, current);
    void current.finally(() => {
      if (activeWhatsAppProcessing.get(key) === current) activeWhatsAppProcessing.delete(key);
    });
  }, delay);
}

async function processWhatsAppBatch(batch: PendingWhatsAppBatch) {
  const latestTimestamp = Math.max(...batch.messages.map(message => message.timestamp));
  const replyWindowMs = 5 * 60 * 1000;
  const messageIds = batch.messages.map(message => message.id);
  try {
    if (Date.now() - latestTimestamp > replyWindowMs) {
      console.warn("Lote de WhatsApp ignorado: venció la ventana de respuesta.");
      return;
    }
    // El orden original se conserva y se presenta como un único turno del cliente.
    const combinedText = batch.messages.map(message => message.text.trim()).filter(Boolean).join("\n");
    if (!combinedText) return;
    const result = await chat(batch.businessSlug, batch.customerId, combinedText, "whatsapp");
    const buttons = (result as typeof result & { interactiveButtons?: Array<{ id: string; title: string }> }).interactiveButtons;
    if (buttons?.length) {
      // Un único mensaje interactivo contiene la presentación/respuesta y sus botones.
      if (Date.now() - latestTimestamp <= replyWindowMs) {
        await sendWhatsAppButtons(batch.phoneNumberId, batch.customerId, result.reply || "Elegí una opción:", buttons);
      }
    } else {
      const replies = "replies" in result ? result.replies : undefined;
      const outgoingMessages = replies?.length
        ? replies
        : splitIntoShortMessages(result.reply || "");
      for (const outgoingMessage of outgoingMessages) {
        if (Date.now() - latestTimestamp > replyWindowMs) {
          console.warn("Respuesta automática cancelada: venció la ventana de 5 minutos.");
          break;
        }
        if (outgoingMessage.trim()) await sendWhatsAppText(batch.phoneNumberId, batch.customerId, outgoingMessage);
      }
    }
  } catch (processingError) {
    // Permite que Meta reintente si el lote falló antes de completar su procesamiento.
    await query("DELETE FROM webhook_messages WHERE message_id = ANY($1::text[])", [messageIds]);
    console.error("Error procesando lote de WhatsApp:", processingError);
  }
}

app.post("/webhook", async (req, res) => {
  if (!webhookSignatureValid(req)) return res.status(401).send("Firma de Meta inválida o META_APP_SECRET no configurado.");
  try {
    const messages = extractWhatsAppMessages(req.body);
    for (const item of messages) {
      if (!item.message.id) continue;
      const interactiveId = item.message.interactive?.button_reply?.id || item.message.interactive?.list_reply?.id;
      const inboundText = item.message.type === "text" ? item.message.text?.body : interactiveId;
      if (!inboundText) continue;
      const inboundTimestamp = Number(item.message.timestamp) * 1000;
      const inboundAge = Date.now() - inboundTimestamp;
      const replyWindowMs = 5 * 60 * 1000;
      if (!Number.isFinite(inboundTimestamp) || inboundTimestamp <= 0 || inboundAge > replyWindowMs || inboundAge < -60_000) {
        console.warn("Mensaje de WhatsApp ignorado: fuera de la ventana de respuesta de 5 minutos.");
        continue;
      }
      const business = await getBusinessByPhoneNumberId(item.phoneNumberId);
      if (!business) { console.warn("No hay negocio configurado para phone_number_id", item.phoneNumberId); continue; }
      const inserted = await query("INSERT INTO webhook_messages(message_id) VALUES($1) ON CONFLICT DO NOTHING RETURNING message_id", [item.message.id]);
      if (!inserted.rowCount) continue;

      const key = `${item.phoneNumberId}:${item.message.from}`;
      const existing = pendingWhatsAppBatches.get(key);
      if (existing) {
        clearTimeout(existing.timer);
        existing.messages.push({ id: item.message.id, text: inboundText, timestamp: inboundTimestamp });
        scheduleWhatsAppBatch(key, existing);
      } else {
        const batch: PendingWhatsAppBatch = {
          phoneNumberId: item.phoneNumberId,
          customerId: item.message.from,
          businessSlug: business.slug,
          messages: [{ id: item.message.id, text: inboundText, timestamp: inboundTimestamp }],
          timer: setTimeout(() => undefined, 0),
          startedAt: Date.now()
        };
        pendingWhatsAppBatches.set(key, batch);
        scheduleWhatsAppBatch(key, batch);
      }
    }
    // Confirmar la recepción a Meta sin esperar la respuesta del modelo.
    return res.sendStatus(200);
  } catch (error) {
    console.error("Error recibiendo webhook de WhatsApp:", error);
    return res.status(500).send("Error recibiendo webhook.");
  }
});

app.post("/api/chat/:slug", async (req, res) => {
  const ip = req.ip || "unknown";
  if (hitLimit(chatAttempts, `${ip}:${req.params.slug}`, 30, 60 * 1000)) return res.status(429).json({ error: "Demasiados mensajes. Esperá un momento e intentá nuevamente." });
  const parsed = z.object({ message: z.string().trim().min(1).max(4000), sessionId: z.string().trim().min(1).max(120) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Mensaje o sesión inválidos." });
  try { return res.json(await chat((req.params.slug === "demo" ? "calcetinfixs-system" : req.params.slug), parsed.data.sessionId, parsed.data.message)); }
  catch (error) {
    const message = error instanceof Error ? error.message : "Error interno";
    return res.status(message.includes("negocio activo") ? 404 : 500).json({ error: message });
  }
});


// El navegador consulta esta ruta para recibir respuestas del asesor sin recargar la página.
app.get("/api/chat/:slug/:sessionId/messages", async (req, res) => {
  const slug = String(req.params.slug || "");
  const sessionId = String(req.params.sessionId || "");
  if (!/^[a-z0-9-]{3,50}$/.test(slug) || !/^[a-zA-Z0-9_-]{8,120}$/.test(sessionId)) {
    return res.status(400).json({ error: "Identificador de conversación inválido." });
  }
  try {
    const result = await query<{ messages: Array<{ role: string; content: string }>; human_handoff: boolean }>(
      `SELECT c.messages, c.human_handoff
       FROM conversations c JOIN businesses b ON b.id=c.business_id
       WHERE b.slug=$1 AND c.customer_id=$2 AND c.channel='web' AND b.active=TRUE LIMIT 1`,
      [slug === "demo" ? "calcetinfixs-system" : slug, sessionId]
    );
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    return res.json({ messages: result.rows[0]?.messages || [], handoff: result.rows[0]?.human_handoff || false });
  } catch (error) {
    console.error("Error consultando mensajes:", error);
    return res.status(500).json({ error: "No se pudieron consultar los mensajes." });
  }
});

const businessSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]{3,50}$/), name: z.string().trim().min(2).max(120),
  category: z.string().max(100).default("Comercio"), description: z.string().max(5000).default(""),
  products_services: z.string().max(10000).default(""), prices: z.string().max(5000).default(""),
  hours: z.string().max(2000).default(""), address: z.string().max(1000).default(""),
  payment_methods: z.string().max(2000).default(""), human_contact: z.string().max(1000).default(""),
  objective: z.string().max(1000).default("Atender consultas y captar potenciales clientes"),
  tone: z.string().max(500).default("Amable y profesional"), phone_number_id: z.string().max(100).nullable().optional()
});
const ownerKnowledgeSchema = z.object({
  company: z.string().max(12000).default(""), services: z.string().max(20000).default(""),
  prices: z.string().max(12000).default(""), faq: z.string().max(20000).default(""),
  contact: z.string().max(8000).default(""), policies: z.string().max(12000).default(""),
  instructions: z.string().max(20000).default("")
});
app.get("/api/admin/owner-knowledge", requireAdmin, async (_req, res) => {
  try {
    await query(`INSERT INTO owner_bot_knowledge (id) VALUES (1) ON CONFLICT (id) DO NOTHING`);
    const business = await query(`SELECT b.id,b.slug,b.name,b.category,b.description,b.products_services,b.prices AS business_prices,b.hours,b.address,b.payment_methods,b.human_contact,b.objective,b.tone,b.phone_number_id,b.active,b.is_demo
      FROM businesses b WHERE COALESCE(b.is_demo,FALSE)=TRUE OR lower(trim(b.slug)) IN ('demo','calcetinfixs') OR lower(trim(b.name)) IN ('negocio demo','calcetinfixs') OR lower(COALESCE(b.description,'')) LIKE '%chat principal de demostración%' ORDER BY (CASE WHEN lower(trim(b.slug))='demo' THEN 100 ELSE 0 END + CASE WHEN lower(trim(b.name))='negocio demo' THEN 50 ELSE 0 END + CASE WHEN NULLIF(trim(b.description),'') IS NOT NULL THEN 5 ELSE 0 END + CASE WHEN NULLIF(trim(b.products_services),'') IS NOT NULL THEN 5 ELSE 0 END + CASE WHEN NULLIF(trim(b.hours),'') IS NOT NULL THEN 3 ELSE 0 END + CASE WHEN NULLIF(trim(b.address),'') IS NOT NULL THEN 2 ELSE 0 END + CASE WHEN NULLIF(trim(b.human_contact),'') IS NOT NULL THEN 2 ELSE 0 END + CASE WHEN NULLIF(trim(b.prices),'') IS NOT NULL THEN 2 ELSE 0 END) DESC, b.is_demo DESC NULLS LAST, b.created_at ASC LIMIT 1`);
    const knowledge = await query("SELECT company,services,prices AS knowledge_prices,faq,contact,policies,instructions,updated_at FROM owner_bot_knowledge WHERE id=1");
    res.setHeader("Cache-Control", "no-store");
    res.json({ ...(business.rows[0] || {}), ...(knowledge.rows[0] || {}), demo_configured: Boolean(business.rows[0]) });
  } catch (e) { res.status(500).json({ error: e instanceof Error ? e.message : "No se pudo cargar la configuración." }); }
});
app.put("/api/admin/owner-knowledge", requireAdmin, async (req, res) => {
  const knowledgeParsed = ownerKnowledgeSchema.safeParse(req.body);
  const businessParsed = businessSchema.omit({ slug: true }).safeParse({ ...req.body, prices: req.body.business_prices ?? "" });
  if (!knowledgeParsed.success || !businessParsed.success) return res.status(400).json({ error: "Revisá los campos de la configuración." });
  try {
    const d = knowledgeParsed.data;
    const demo = await query("UPDATE businesses SET name=$1,category=$2,description=$3,products_services=$4,prices=$5,hours=$6,address=$7,payment_methods=$8,human_contact=$9,objective=$10,tone=$11,phone_number_id=$12,updated_at=NOW() WHERE id=(SELECT id FROM businesses WHERE COALESCE(is_demo,FALSE)=TRUE OR lower(trim(slug)) IN ('demo','calcetinfixs') OR lower(trim(name)) IN ('negocio demo','calcetinfixs') OR lower(COALESCE(description,'')) LIKE '%chat principal de demostración%' ORDER BY (CASE WHEN lower(trim(slug))='demo' THEN 100 ELSE 0 END + CASE WHEN lower(trim(name))='negocio demo' THEN 50 ELSE 0 END + CASE WHEN NULLIF(trim(description),'') IS NOT NULL THEN 5 ELSE 0 END + CASE WHEN NULLIF(trim(products_services),'') IS NOT NULL THEN 5 ELSE 0 END + CASE WHEN NULLIF(trim(hours),'') IS NOT NULL THEN 3 ELSE 0 END + CASE WHEN NULLIF(trim(address),'') IS NOT NULL THEN 2 ELSE 0 END + CASE WHEN NULLIF(trim(human_contact),'') IS NOT NULL THEN 2 ELSE 0 END + CASE WHEN NULLIF(trim(prices),'') IS NOT NULL THEN 2 ELSE 0 END) DESC, is_demo DESC NULLS LAST, created_at ASC LIMIT 1) RETURNING id", [businessParsed.data.name,businessParsed.data.category,businessParsed.data.description,businessParsed.data.products_services,businessParsed.data.prices,businessParsed.data.hours,businessParsed.data.address,businessParsed.data.payment_methods,businessParsed.data.human_contact,businessParsed.data.objective,businessParsed.data.tone,businessParsed.data.phone_number_id || null]);
    if (!demo.rowCount) return res.status(404).json({ error: "No se encontró Negocio Demo. Ejecutá primero la migración 005." });
    const result = await query(`INSERT INTO owner_bot_knowledge (id,company,services,prices,faq,contact,policies,instructions,updated_at)
      VALUES (1,$1,$2,$3,$4,$5,$6,$7,NOW()) ON CONFLICT (id) DO UPDATE SET company=EXCLUDED.company,services=EXCLUDED.services,prices=EXCLUDED.prices,faq=EXCLUDED.faq,contact=EXCLUDED.contact,policies=EXCLUDED.policies,instructions=EXCLUDED.instructions,updated_at=NOW()
      RETURNING company,services,prices AS knowledge_prices,faq,contact,policies,instructions,updated_at`, [d.company,d.services,d.prices,d.faq,d.contact,d.policies,d.instructions]);
    res.json({ ...businessParsed.data, ...result.rows[0] });
  } catch (e) { res.status(500).json({ error: e instanceof Error ? e.message : "No se pudo guardar la configuración." }); }
});
app.delete("/api/admin/owner-knowledge", requireAdmin, async (_req, res) => {
  try {
    await query("UPDATE owner_bot_knowledge SET company='',services='',prices='',faq='',contact='',policies='',instructions='',updated_at=NOW() WHERE id=1");
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e instanceof Error ? e.message : "No se pudo limpiar la información." }); }
});

app.get("/api/admin/whatsapp-settings", requireAdmin, async (_req, res) => {
  try { res.json({ phone_number_id: await getConfiguredWhatsAppPhoneNumberId() || "" }); }
  catch (e) { res.status(500).json({ error: e instanceof Error ? e.message : "No se pudo cargar la configuración de WhatsApp." }); }
});
app.put("/api/admin/whatsapp-settings", requireAdmin, async (req, res) => {
  const parsed = z.object({ phone_number_id: z.string().trim().min(5).max(100) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Ingresá un Phone Number ID válido." });
  try {
    await query("INSERT INTO app_settings(key,value,updated_at) VALUES('whatsapp_phone_number_id',$1,NOW()) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=NOW()", [parsed.data.phone_number_id]);
    res.json({ ok: true, phone_number_id: parsed.data.phone_number_id });
  } catch (e) { res.status(500).json({ error: e instanceof Error ? e.message : "No se pudo guardar el ID." }); }
});

app.get("/api/admin/businesses", requireAdmin, async (_req, res) => {
  try { res.json(await listBusinesses()); } catch (e) { res.status(500).json({ error: e instanceof Error ? e.message : "Error" }); }
});
app.post("/api/admin/businesses", requireAdmin, async (req, res) => {
  const parsed = businessSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  if (parsed.data.slug === "demo" || parsed.data.slug === "calcetinfixs") return res.status(400).json({ error: "Ese identificador está reservado para Negocio Demo." });
  try { res.status(201).json(await saveBusiness(parsed.data)); } catch (e) { res.status(500).json({ error: e instanceof Error ? e.message : "Error" }); }
});
app.put("/api/admin/businesses/:slug", requireAdmin, async (req, res) => {
  const parsed = businessSchema.omit({ slug: true }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    const exists = await query("SELECT id,is_demo FROM businesses WHERE slug=$1", [req.params.slug]);
    if (!exists.rowCount) return res.status(404).json({ error: "Empresa no encontrada." });
    if (exists.rows[0].is_demo) return res.status(403).json({ error: "Negocio Demo solo se modifica desde su configuración exclusiva." });
    const data = { ...parsed.data, slug: req.params.slug };
    const saved = await saveBusiness(data);
    res.json(saved);
  } catch (e) { res.status(500).json({ error: e instanceof Error ? e.message : "Error" }); }
});
app.patch("/api/admin/businesses/:slug/active", requireAdmin, async (req, res) => {
  const parsed = z.object({ active: z.boolean() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Estado inválido." });
  try {
    const r = await query("UPDATE businesses SET active=$2, updated_at=NOW() WHERE slug=$1 RETURNING slug,name,active", [req.params.slug, parsed.data.active]);
    if (!r.rowCount) return res.status(404).json({ error: "Empresa no encontrada." });
    res.json(r.rows[0]);
  } catch (e) { res.status(500).json({ error: e instanceof Error ? e.message : "Error" }); }
});
app.get("/api/admin/conversations", requireAdmin, async (_req, res) => {
  try {
    const r = await query(`SELECT c.id,c.customer_id,c.customer_name,c.channel,c.messages,c.human_handoff,c.updated_at,b.name AS business_name,b.slug AS business_slug,COALESCE((SELECT value FROM app_settings WHERE key='whatsapp_phone_number_id'),b.phone_number_id) AS phone_number_id FROM conversations c JOIN businesses b ON b.id=c.business_id ORDER BY c.updated_at DESC LIMIT 200`);
    res.json(r.rows);
  } catch (e) { res.status(500).json({ error: e instanceof Error ? e.message : "Error" }); }
});
app.post("/api/admin/conversations/:id/reply", requireAdmin, async (req, res) => {
  const parsed = z.object({ message: z.string().trim().min(1).max(4000) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "La respuesta no puede estar vacía." });
  try {
    const found = await query<{ id: string; customer_id: string; channel: "web" | "whatsapp"; messages: Array<{role:string;content:string}>; phone_number_id: string | null }>(
      `SELECT c.id,c.customer_id,c.channel,c.messages,COALESCE((SELECT value FROM app_settings WHERE key='whatsapp_phone_number_id'),b.phone_number_id) AS phone_number_id FROM conversations c JOIN businesses b ON b.id=c.business_id WHERE c.id=$1`, [req.params.id]);
    const conversation = found.rows[0];
    if (!conversation) return res.status(404).json({ error: "Conversación no encontrada." });
    if (conversation.channel === "whatsapp") {
      if (!conversation.phone_number_id) return res.status(400).json({ error: "La empresa no tiene un número de WhatsApp configurado." });
      await sendWhatsAppText(conversation.phone_number_id, conversation.customer_id, parsed.data.message);
    }
    const messages = [...(conversation.messages || []), { role: "human", content: parsed.data.message }].slice(-24);
    await query("UPDATE conversations SET messages=$2::jsonb,human_handoff=TRUE,updated_at=NOW() WHERE id=$1", [req.params.id, JSON.stringify(messages)]);
    res.json({ ok: true, sentToWhatsApp: conversation.channel === "whatsapp", deliveredToWeb: conversation.channel === "web", messages });
  } catch (e) { res.status(500).json({ error: e instanceof Error ? e.message : "No se pudo enviar la respuesta." }); }
});
app.post("/api/admin/conversations/:id/resume", requireAdmin, async (req, res) => {
  try {
    const found = await query<{ id: string; customer_id: string; channel: "web" | "whatsapp"; messages: Array<{role:string;content:string}>; phone_number_id: string | null }>(
      "SELECT c.id,c.customer_id,c.channel,c.messages,COALESCE((SELECT value FROM app_settings WHERE key='whatsapp_phone_number_id'),b.phone_number_id) AS phone_number_id FROM conversations c JOIN businesses b ON b.id=c.business_id WHERE c.id=$1", [req.params.id]);
    const conversation = found.rows[0];
    if (!conversation) return res.status(404).json({ error: "Conversación no encontrada." });
    const resumeMessage = "¡Ya estoy de vuelta! A partir de ahora vuelvo a atenderte automáticamente. Si necesitás hablar con una persona, podés pedírmelo cuando quieras.";
    if (conversation.channel === "whatsapp") {
      if (!conversation.phone_number_id) return res.status(400).json({ error: "La empresa no tiene un número de WhatsApp configurado." });
      await sendWhatsAppText(conversation.phone_number_id, conversation.customer_id, resumeMessage);
    }
    const messages = [...(conversation.messages || []), { role: "assistant", content: resumeMessage }].slice(-24);
    await query("UPDATE conversations SET messages=$2::jsonb,human_handoff=FALSE,updated_at=NOW() WHERE id=$1", [req.params.id, JSON.stringify(messages)]);
    res.json({ ok: true, messages });
  } catch (e) { res.status(500).json({ error: e instanceof Error ? e.message : "Error" }); }
});
app.get("/api/admin/leads", requireAdmin, async (_req, res) => {
  try {
    const r = await query("SELECT l.*,b.name AS business_name FROM leads l JOIN businesses b ON b.id=l.business_id ORDER BY l.created_at DESC LIMIT 200");
    res.json(r.rows);
  } catch (e) { res.status(500).json({ error: e instanceof Error ? e.message : "Error" }); }
});
app.delete("/api/admin/leads/:id", requireAdmin, async (req, res) => {
  try {
    const r = await query("DELETE FROM leads WHERE id=$1 RETURNING id", [req.params.id]);
    if (!r.rowCount) return res.status(404).json({ error: "Potencial cliente no encontrado." });
    res.json({ ok: true, deletedId: r.rows[0].id });
  } catch (e) { res.status(500).json({ error: e instanceof Error ? e.message : "No se pudo quitar el potencial cliente." }); }
});

async function start() {
  // El arranque del servidor nunca inicia conversaciones ni envía saludos a clientes.
  // Los mensajes de WhatsApp salen por el webhook ante mensajes entrantes o por acciones manuales del panel.
  assertProductionConfig();
  await query("SELECT 1");
  app.listen(config.port, "0.0.0.0", () => console.log(`Basic Chatbot escuchando en puerto ${config.port}`));
}
start().catch(error => { console.error("No se pudo iniciar:", error); process.exit(1); });
