import { config } from "./config";

type MetaMessage = { from: string; id: string; timestamp?: string; type: string; text?: { body?: string }; interactive?: { button_reply?: { id?: string; title?: string }; list_reply?: { id?: string; title?: string } } };
type MetaChange = { value?: { metadata?: { phone_number_id?: string }; messages?: MetaMessage[] } };

export async function sendWhatsAppText(phoneNumberId: string, to: string, body: string) {
  if (!config.metaToken) throw new Error("Falta META_ACCESS_TOKEN.");
  const response = await fetch(`https://graph.facebook.com/${config.graphVersion}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.metaToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { preview_url: false, body } })
  });
  if (!response.ok) throw new Error(`Meta API respondió ${response.status}: ${await response.text()}`);
}

export async function sendWhatsAppButtons(phoneNumberId: string, to: string, body: string, buttons: Array<{ id: string; title: string }>) {
  if (!config.metaToken) throw new Error("Falta META_ACCESS_TOKEN.");
  const response = await fetch(`https://graph.facebook.com/${config.graphVersion}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.metaToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, type: "interactive", interactive: {
      type: "button", body: { text: body }, action: { buttons: buttons.slice(0, 3).map(button => ({ type: "reply", reply: { id: button.id, title: button.title.slice(0, 20) } })) }
    } })
  });
  if (!response.ok) throw new Error(`Meta API respondió ${response.status}: ${await response.text()}`);
}

export function extractWhatsAppMessages(body: { entry?: Array<{ changes?: MetaChange[] }> }) {
  const out: Array<{ phoneNumberId: string; message: MetaMessage }> = [];
  for (const entry of body.entry || []) for (const change of entry.changes || []) {
    const phoneNumberId = change.value?.metadata?.phone_number_id;
    if (!phoneNumberId) continue;
    for (const message of change.value?.messages || []) out.push({ phoneNumberId, message });
  }
  return out;
}
