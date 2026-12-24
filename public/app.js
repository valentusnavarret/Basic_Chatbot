const form = document.getElementById("chatform");
const input = document.getElementById("message");
const box = document.getElementById("messages");
const sessionId = localStorage.getItem("cwsp-demo-session") || `demo-${crypto.randomUUID()}`;
localStorage.setItem("cwsp-demo-session", sessionId);
let lastRendered = "";
let polling = false;
let currentHandoff = false;

function addMessage(text, who, extraClass = "") {
  const row = document.createElement("div");
  row.className = `message-row ${who === "user" ? "user-row" : "bot-row"}`;
  const bubble = document.createElement("div");
  bubble.className = `bubble ${who === "user" ? "user" : "bot"} ${extraClass}`.trim();
  bubble.textContent = text;
  row.appendChild(bubble);
  box.appendChild(row);
  box.scrollTop = box.scrollHeight;
  return row;
}

function renderHistory(messages) {
  const signature = JSON.stringify(messages || []);
  if (signature === lastRendered) return;
  lastRendered = signature;
  box.replaceChildren();
  if (!messages || messages.length === 0) {
    addMessage("¡Hola! Soy el asistente virtual de CalcetinFixs. Elegí qué te gustaría consultar y te voy guiando.", "bot");
    renderMenuOptions([
      { id: "demo_services", title: "Ver servicios" },
      { id: "demo_prices", title: "Consultar precios" },
      { id: "demo_advisor", title: "Hablar con asesor" }
    ]);
    return;
  }
  for (const message of messages) {
    const role = message.role === "user" ? "user" : "bot";
    addMessage(message.content || "", role, message.role === "human" ? "human-reply" : "");
  }
}


function renderMenuOptions(options) {
  const previous = document.getElementById("chat-menu-options");
  if (previous) previous.remove();
  if (!Array.isArray(options) || !options.length || currentHandoff) return;
  const wrap = document.createElement("div");
  wrap.id = "chat-menu-options";
  wrap.className = "chat-menu-options";
  for (const option of options) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "chat-menu-option";
    button.textContent = option.title;
    button.addEventListener("click", () => {
      input.value = option.id;
      form.requestSubmit();
    });
    wrap.appendChild(button);
  }
  box.appendChild(wrap);
  box.scrollTop = box.scrollHeight;
}

async function syncConversation() {
  if (polling) return;
  polling = true;
  try {
    const response = await fetch(`/api/chat/demo/${encodeURIComponent(sessionId)}/messages`, { cache: "no-store" });
    if (!response.ok) return;
    const data = await response.json();
    currentHandoff = Boolean(data.handoff);
    renderHistory(data.messages);
    if (data.handoff) {
      input.placeholder = "Un asesor está atendiendo esta conversación…";
    } else {
      input.placeholder = "Escribí tu consulta…";
    }
  } catch (error) {
    console.warn("No se pudo sincronizar la conversación:", error);
  } finally {
    polling = false;
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = input.value.trim();
  if (!message) return;
  input.value = "";
  const button = form.querySelector("button");
  button.disabled = true;
  input.disabled = true;

  // Primero se muestra el mensaje del cliente; el indicador queda debajo.
  addMessage(message, "user");
  const typing = currentHandoff ? null : addMessage("Estoy preparando una respuesta…", "bot", "typing");
  try {
    const response = await fetch("/api/chat/demo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, sessionId })
    });
    const data = await response.json().catch(() => ({}));
    if (typing) typing.remove();
    if (!response.ok) throw new Error(data.error || `No se pudo completar la consulta (HTTP ${response.status}).`);
    await syncConversation();
    renderMenuOptions(data.interactiveButtons);
  } catch (error) {
    if (typing) typing.remove();
    await syncConversation();
    addMessage(error.message || "No se pudo conectar con el asistente. Intentá nuevamente.", "bot");
  } finally {
    button.disabled = false;
    input.disabled = false;
    input.focus();
  }
});

syncConversation();
window.setInterval(syncConversation, 2000);
