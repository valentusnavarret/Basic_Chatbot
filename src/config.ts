import dotenv from "dotenv";
dotenv.config();

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Falta configurar ${name} en el entorno.`);
  return value;
}

export const config = {
  port: Number(process.env.PORT || 3000),
  databaseUrl: process.env.DATABASE_URL || "",
  groqKey: process.env.GROQ_API_KEY || "",
  groqModel: process.env.GROQ_MODEL || "openai/gpt-oss-120b",
  adminUsername: process.env.ADMIN_USERNAME || "",
  adminPasswordHash: process.env.ADMIN_PASSWORD_HASH || "",
  adminSessionSecret: process.env.ADMIN_SESSION_SECRET || "",
  verifyToken: process.env.WEBHOOK_VERIFY_TOKEN || "",
  metaToken: process.env.META_ACCESS_TOKEN || "",
  metaAppSecret: process.env.META_APP_SECRET || "",
  graphVersion: process.env.META_GRAPH_VERSION || "v23.0"
};

export function assertProductionConfig() {
  required("DATABASE_URL");
  required("ADMIN_USERNAME");
  required("ADMIN_PASSWORD_HASH");
  required("ADMIN_SESSION_SECRET");
  if (!config.groqKey) console.warn("GROQ_API_KEY no configurada: el chat IA no responderá.");
}
