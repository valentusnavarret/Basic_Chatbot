import express from "express";
import { z } from "zod";
import { config, assertProductionConfig } from "./config";
import { query } from "./db";
import { getBusinessByPhoneNumberId, listBusinesses, saveBusiness } from "./businesses";
import { chat } from "./chat";
import { extractWhatsAppMessages, sendWhatsAppText } from "./whatsapp";

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static("public"));

function admin(req: express.Request, res: express.Response, next: express.NextFunction) {
  const key = req.header("x-admin-key");
  if (!config.adminKey || key !== config.adminKey) return res.status(401).json({ error: "No autorizado" });
  next();
}

app.get("/health", (_req, res) => res.json({ ok: true, service: "ChatbotWSP", timestamp: new Date().toISOString() }));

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
      if (!business) {
        console.warn("No hay negocio configurado para phone_number_id", item.phoneNumberId);
        continue;
      }
      const result = await chat(business.slug, item.message.from, item.message.text.body);
      await sendWhatsAppText(item.phoneNumberId, item.message.from, result.reply);
    }
  } catch (error) {
    console.error("Error procesando webhook de WhatsApp:", error);
  }
});

app.post("/api/chat/:slug", async (req, res) => {
  const schema = z.object({ message: z.string().trim().min(1).max(4000), sessionId: z.string().trim().min(1).max(120) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Mensaje o sesión inválidos." });
  try {
    const result = await chat(req.params.slug, parsed.data.sessionId, parsed.data.message);
    return res.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Error interno";
    return res.status(message.includes("negocio activo") ? 404 : 500).json({ error: message });
  }
});

app.get("/api/admin/businesses", admin, async (_req, res) => {
  try { res.json(await listBusinesses()); }
  catch (e) { res.status(500).json({ error: e instanceof Error ? e.message : "Error" }); }
});

app.post("/api/admin/businesses", admin, async (req, res) => {
  const schema = z.object({
    slug: z.string().regex(/^[a-z0-9-]{3,50}$/),
    name: z.string().min(2),
    category: z.string().default("Comercio"),
    description: z.string().default(""),
    products_services: z.string().default(""),
    prices: z.string().default(""),
    hours: z.string().default(""),
    address: z.string().default(""),
    payment_methods: z.string().default(""),
    human_contact: z.string().default(""),
    objective: z.string().default("Atender consultas y captar potenciales clientes"),
    tone: z.string().default("Amable y profesional"),
    phone_number_id: z.string().nullable().optional()
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try { res.status(201).json(await saveBusiness(parsed.data)); }
  catch (e) { res.status(500).json({ error: e instanceof Error ? e.message : "Error" }); }
});

app.get("/api/admin/leads", admin, async (_req, res) => {
  try {
    const r = await query("SELECT l.*, b.name AS business_name FROM leads l JOIN businesses b ON b.id=l.business_id ORDER BY l.created_at DESC LIMIT 200");
    res.json(r.rows);
  } catch (e) { res.status(500).json({ error: e instanceof Error ? e.message : "Error" }); }
});

async function start() {
  assertProductionConfig();
  if (process.env.DATABASE_URL) await query("SELECT 1");
  app.listen(config.port, "0.0.0.0", () => {
  console.log(`ChatbotWSP escuchando en puerto ${config.port}`);
});
}
start().catch(error => { console.error("No se pudo iniciar:", error); process.exit(1); });
