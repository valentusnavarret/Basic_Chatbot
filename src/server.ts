import express from "express";
import { z } from "zod";
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { config, assertProductionConfig } from "./config";
import { query } from "./db";
import { getBusinessByPhoneNumberId, listBusinesses, saveBusiness } from "./businesses";
import { chat } from "./chat";
import { extractWhatsAppMessages, sendWhatsAppText } from "./whatsapp";

const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "1mb" }));
app.use(express.static("public"));

const COOKIE_NAME = "basic_chatbot_admin";
const SESSION_TTL_SECONDS = 8 * 60 * 60;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function safeEqual(a: string, b: string) {
  const aa = Buffer.from(a);
  const bb = Buffer.from(b);
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}

function verifyPassword(password: string, stored: string) {
  // Formato: scrypt$<salt hex>$<hash hex>. Generar con scripts/hash-password.mjs.
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  try {
    const actual = scryptSync(password, Buffer.from(parts[1], "hex"), 64).toString("hex");
    return safeEqual(actual, parts[2]);
  } catch {
    return false;
  }
}

function sign(payload: string) {
  return createHmac("sha256", config.adminSessionSecret).update(payload).digest("hex");
}

function makeSession(username: string) {
  const payload = Buffer.from(JSON.stringify({ username, exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

function validSession(token: string | undefined) {
  if (!token || !config.adminSessionSecret) return false;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra) return false;
  if (!safeEqual(sign(payload), signature)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { username?: string; exp?: number };
    return data.username === config.adminUsername && typeof data.exp === "number" && data.exp > Date.now() / 1000;
  } catch {
    return false;
  }
}

function readCookie(req: express.Request, name: string) {
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) return decodeURIComponent(part.slice(index + 1).trim());
  }
  return undefined;
}

function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (!validSession(readCookie(req, COOKIE_NAME))) return res.status(401).json({ error: "Sesión no válida o vencida." });
  next();
}

function setSessionCookie(res: express.Response, value: string) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${COOKIE_NAME}=${encodeURIComponent(value)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_SECONDS}${secure}`);
}

app.get("/health", (_req, res) => res.json({ ok: true, service: "Basic Chatbot", timestamp: new Date().toISOString() }));
app.get("/admin", (_req, res) => res.sendFile("admin.html", { root: "public" }));

app.post("/api/admin/login", (req, res) => {
  const ip = req.ip || "unknown";
  const now = Date.now();
  const attempt = loginAttempts.get(ip);
  if (attempt && attempt.resetAt > now && attempt.count >= 8) return res.status(429).json({ error: "Demasiados intentos. Esperá 15 minutos." });

  const parsed = z.object({ username: z.string().min(1).max(100), password: z.string().min(1).max(200) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Completá usuario y contraseña." });
  const valid = safeEqual(parsed.data.username, config.adminUsername) && verifyPassword(parsed.data.password, config.adminPasswordHash);
  if (!valid) {
    const current = attempt && attempt.resetAt > now ? attempt : { count: 0, resetAt: now + 15 * 60 * 1000 };
    current.count += 1;
    loginAttempts.set(ip, current);
    return res.status(401).json({ error: "Usuario o contraseña incorrectos." });
  }
  loginAttempts.delete(ip);
  setSessionCookie(res, makeSession(config.adminUsername));
  return res.json({ ok: true, username: config.adminUsername });
});

app.get("/api/admin/me", requireAdmin, (_req, res) => res.json({ authenticated: true, username: config.adminUsername }));
app.post("/api/admin/logout", (_req, res) => {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`);
  res.json({ ok: true });
});

app.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  if (mode === "subscribe" && token === config.verifyToken) return res.status(200).send(challenge);
  return res.sendStatus(403);
});

app.post("/webhook", async (req, res) => {
  res.sendStatus(200);
  try {
    const messages = extractWhatsAppMessages(req.body);
    for (const item of messages) {
      if (item.message.type !== "text" || !item.message.text?.body) continue;
      const business = await getBusinessByPhoneNumberId(item.phoneNumberId);
      if (!business) { console.warn("No hay negocio configurado para phone_number_id", item.phoneNumberId); continue; }
      const result = await chat(business.slug, item.message.from, item.message.text.body);
      await sendWhatsAppText(item.phoneNumberId, item.message.from, result.reply);
    }
  } catch (error) { console.error("Error procesando webhook de WhatsApp:", error); }
});

app.post("/api/chat/:slug", async (req, res) => {
  const parsed = z.object({ message: z.string().trim().min(1).max(4000), sessionId: z.string().trim().min(1).max(120) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Mensaje o sesión inválidos." });
  try {
    const result = await chat(req.params.slug, parsed.data.sessionId, parsed.data.message);
    return res.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Error interno";
    return res.status(message.includes("negocio activo") ? 404 : 500).json({ error: message });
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

app.get("/api/admin/businesses", requireAdmin, async (_req, res) => {
  try { res.json(await listBusinesses()); }
  catch (e) { res.status(500).json({ error: e instanceof Error ? e.message : "Error" }); }
});
app.post("/api/admin/businesses", requireAdmin, async (req, res) => {
  const parsed = businessSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try { res.status(201).json(await saveBusiness(parsed.data)); }
  catch (e) { res.status(500).json({ error: e instanceof Error ? e.message : "Error" }); }
});
app.get("/api/admin/conversations", requireAdmin, async (_req, res) => {
  try {
    const r = await query(`SELECT c.id, c.customer_id, c.messages, c.human_handoff, c.updated_at, b.name AS business_name, b.slug AS business_slug FROM conversations c JOIN businesses b ON b.id=c.business_id ORDER BY c.updated_at DESC LIMIT 200`);
    res.json(r.rows);
  } catch (e) { res.status(500).json({ error: e instanceof Error ? e.message : "Error" }); }
});
app.get("/api/admin/leads", requireAdmin, async (_req, res) => {
  try {
    const r = await query("SELECT l.*, b.name AS business_name FROM leads l JOIN businesses b ON b.id=l.business_id ORDER BY l.created_at DESC LIMIT 200");
    res.json(r.rows);
  } catch (e) { res.status(500).json({ error: e instanceof Error ? e.message : "Error" }); }
});

async function start() {
  assertProductionConfig();
  await query("SELECT 1");
  app.listen(config.port, "0.0.0.0", () => console.log(`Basic Chatbot escuchando en puerto ${config.port}`));
}
start().catch(error => { console.error("No se pudo iniciar:", error); process.exit(1); });
