const form = document.getElementById("chatform");
const input = document.getElementById("message");
const box = document.getElementById("messages");

const sessionId =
  localStorage.getItem("cwsp-demo-session") || `demo-${crypto.randomUUID()}`;

localStorage.setItem("cwsp-demo-session", sessionId);

function addMessage(text, who, extraClass = "") {
  const row = document.createElement("div");
  row.className = `message-row ${who === "user" ? "user-row" : "bot-row"}`;

  const bubble = document.createElement("div");
  bubble.className = `bubble ${who} ${extraClass}`.trim();
  bubble.textContent = text;

  row.appendChild(bubble);
  box.appendChild(row);
  box.scrollTop = box.scrollHeight;

  return row;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  const message = input.value.trim();
  if (!message) return;

  addMessage(message, "user");
  input.value = "";

  const button = form.querySelector("button");
  button.disabled = true;
  input.disabled = true;

  const typing = addMessage("El asistente está escribiendo…", "bot", "typing");

  try {
    const response = await fetch("/api/chat/demo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, sessionId })
    });

    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error("El servidor devolvió una respuesta que no se pudo interpretar.");
    }

    typing.remove();

    if (!response.ok) {
      addMessage(
        data.error || `No se pudo completar la consulta (HTTP ${response.status}).`,
        "bot"
      );
      return;
    }

    addMessage(
      data.reply || data.error || "No recibí una respuesta. Intentá nuevamente.",
      "bot"
    );
  } catch (error) {
    typing.remove();
    addMessage(
      error.message || "No se pudo conectar con el asistente. Intentá nuevamente.",
      "bot"
    );
  } finally {
    button.disabled = false;
    input.disabled = false;
    input.focus();
  }
});
