const $ = (id) => document.getElementById(id);
const loginSection = $("login");
const dashboard = $("dashboard");
let businessCache = [];

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      data.error?.formErrors?.join(", ") ||
      data.error ||
      `Error HTTP ${response.status}`
    );
  }

  return data;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

function showDashboard() {
  loginSection.classList.add("hidden");
  dashboard.classList.remove("hidden");
  $("logout").classList.remove("hidden");
}

function showLogin() {
  dashboard.classList.add("hidden");
  loginSection.classList.remove("hidden");
  $("logout").classList.add("hidden");
}

function renderConversations(conversations) {
  $("conversation-count").textContent = conversations.length;
  $("handoff-count").textContent = conversations.filter(x => x.human_handoff).length;
  $("conversation-list").innerHTML = conversations.length
    ? conversations.slice(0, 12).map(c => {
        const last = Array.isArray(c.messages) ? c.messages[c.messages.length - 1]?.content : "";
        return `<div class="item"><strong>${escapeHtml(c.business_name)} · ${escapeHtml(c.customer_id)}</strong><span class="badge">${c.channel === "whatsapp" ? "WhatsApp" : "Web"}</span><small>${escapeHtml(last || "Sin mensajes")}</small><span class="badge">${c.human_handoff ? "Requiere atención humana" : "Automatizada"}</span><div class="item-actions"><button class="btn ghost" data-reply="${escapeHtml(c.id)}">Responder</button>${c.human_handoff ? `<button class="btn ghost" data-resume="${escapeHtml(c.id)}">Reactivar bot</button>` : ""}</div></div>`;
      }).join("")
    : `<p>No hay conversaciones todavía.</p>`;
}

async function refreshConversationsQuietly() {
  if (dashboard.classList.contains("hidden") || document.hidden) return;
  try {
    const conversations = await api("/api/admin/conversations");
    renderConversations(conversations);
  } catch (error) {
    // La actualización silenciosa no debe interrumpir el trabajo del asesor.
    console.warn("No se pudo actualizar la lista de conversaciones:", error);
  }
}

async function loadData() {
  $("global-error").textContent = "";

  try {
    const [businesses, conversations, leads] = await Promise.all([
      api("/api/admin/businesses"),
      api("/api/admin/conversations"),
      api("/api/admin/leads")
    ]);

    businessCache = businesses;
    $("business-count").textContent = businesses.length;

    $("lead-count").textContent = leads.length;

    $("business-list").innerHTML = businesses.length
      ? `<table>
          <thead>
            <tr>
              <th>Empresa</th>
              <th>Identificador</th>
              <th>Estado</th>
              <th>WhatsApp ID</th><th>Acciones</th>
            </tr>
          </thead>
          <tbody>
            ${businesses.map(b => `
              <tr>
                <td>${escapeHtml(b.name)}</td>
                <td>${escapeHtml(b.slug)}</td>
                <td>${b.active ? "Activa" : "Inactiva"}</td>
                <td>${escapeHtml(b.phone_number_id || "—")}</td>
                <td><button class="btn ghost" data-edit-business="${escapeHtml(b.slug)}">Editar</button> <button class="btn ghost" data-toggle-business="${escapeHtml(b.slug)}" data-active="${b.active}">${b.active ? "Desactivar" : "Activar"}</button></td>
              </tr>
            `).join("")}
          </tbody>
        </table>`
      : `<p class="muted">Todavía no hay empresas registradas.</p>`;

    renderConversations(conversations);

    $("lead-list").innerHTML = leads.length
      ? leads.slice(0, 12).map(l => `
          <div class="item">
            <strong>
              ${escapeHtml(l.customer_name || l.customer_id)}
            </strong>
            <small>
              ${escapeHtml(l.business_name)} ·
              ${escapeHtml(l.need || "Sin detalle")}
            </small>
            <div class="item-actions">
              <button class="btn ghost" data-delete-lead="${escapeHtml(l.id)}">Quitar de potenciales</button>
            </div>
          </div>
        `).join("")
      : `<p>No hay leads registrados todavía.</p>`;

  } catch (error) {
    if (String(error.message).includes("Sesión") ||
        String(error.message).includes("No autorizado")) {
      showLogin();
    } else {
      $("global-error").textContent = error.message;
    }
  }
}

document.addEventListener("click", async (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  try {
    if (button.dataset.editBusiness) {
      const business = businessCache.find(item => item.slug === button.dataset.editBusiness);
      if (!business) return;
      const form = $("business-form");
      for (const [key, value] of Object.entries(business)) {
        const field = form.elements.namedItem(key);
        if (field && "value" in field) field.value = value ?? "";
      }
      form.scrollIntoView({ behavior: "smooth", block: "center" });
      $("business-feedback").textContent = "Editando " + business.name + ". Guardá el formulario para aplicar los cambios.";
    }
    if (button.dataset.toggleBusiness) {
      const active = button.dataset.active !== "true";
      await api(`/api/admin/businesses/${encodeURIComponent(button.dataset.toggleBusiness)}/active`, {
        method: "PATCH", body: JSON.stringify({ active })
      });
      await loadData();
    }
    if (button.dataset.reply) {
      const message = prompt("Escribí la respuesta para el cliente:");
      if (!message || !message.trim()) return;
      const result = await api(`/api/admin/conversations/${encodeURIComponent(button.dataset.reply)}/reply`, {
        method: "POST", body: JSON.stringify({ message: message.trim() })
      });
      alert(result.sentToWhatsApp ? "Respuesta enviada por WhatsApp y guardada." : "Respuesta enviada al chat web. El cliente la verá automáticamente.");
      await loadData();
    }
    if (button.dataset.resume) {
      if (!confirm("¿Reactivar las respuestas automáticas para esta conversación?")) return;
      await api(`/api/admin/conversations/${encodeURIComponent(button.dataset.resume)}/resume`, { method: "POST" });
      await loadData();
    }
    if (button.dataset.deleteLead) {
      if (!confirm("¿Quitar este potencial cliente de la lista? Esta acción no elimina la conversación ni el historial del chat.")) return;
      await api(`/api/admin/leads/${encodeURIComponent(button.dataset.deleteLead)}`, { method: "DELETE" });
      await loadData();
    }
  } catch (error) {
    alert(error.message);
  }
});

$("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();

  const loginForm = event.currentTarget;
  const loginButton = loginForm.querySelector('button[type="submit"]');

  $("login-error").textContent = "";
  loginButton.disabled = true;
  loginButton.textContent = "Ingresando...";

  const form = new FormData(loginForm);

  try {
    await api("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({
        username: form.get("username"),
        password: form.get("password")
      })
    });

    if (loginForm && loginForm.isConnected && typeof loginForm.reset === "function") loginForm.reset();
    showDashboard();
    await loadData();

  } catch (error) {
    $("login-error").textContent = error.message;
  } finally {
    loginButton.disabled = false;
    loginButton.textContent = "Ingresar al panel";
  }
});

$("logout").addEventListener("click", async () => {
  await api("/api/admin/logout", {
    method: "POST"
  }).catch(() => {});

  showLogin();
});

$("refresh").addEventListener("click", loadData);

$("business-form").addEventListener("submit", async (event) => {
  event.preventDefault();

  const businessForm = event.currentTarget;
  const form = new FormData(businessForm);
  const data = Object.fromEntries(form.entries());

  data.phone_number_id = data.phone_number_id.trim() || null;

  try {
    await api("/api/admin/businesses", {
      method: "POST",
      body: JSON.stringify(data)
    });

    $("business-feedback").textContent =
      "Empresa guardada correctamente.";

    if (businessForm && businessForm.isConnected && typeof businessForm.reset === "function") businessForm.reset();
    await loadData();

  } catch (error) {
    $("business-feedback").textContent = error.message;
  }
});

api("/api/admin/me")
  .then(() => {
    showDashboard();
    return loadData();
  })
  .catch(() => {
    showLogin();
  });
window.setInterval(refreshConversationsQuietly, 2000);


// Centro independiente de conocimiento del asistente propio de CalcetinFixs.
const knowledgeForm = $("bot-knowledge-form");
if (knowledgeForm) {
  async function loadBotKnowledge() {
    const data = await api("/api/admin/bot-knowledge");
    const sections = data.sections || {};
    for (const field of knowledgeForm.elements) {
      if (field.name && Object.prototype.hasOwnProperty.call(sections, field.name)) field.value = sections[field.name] || "";
    }
  }
  knowledgeForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = knowledgeForm.querySelector('button[type="submit"]');
    const values = Object.fromEntries(new FormData(knowledgeForm).entries());
    button.disabled = true;
    $("knowledge-feedback").textContent = "Guardando…";
    try {
      await api("/api/admin/bot-knowledge", { method: "PUT", body: JSON.stringify(values) });
      $("knowledge-feedback").textContent = "Información guardada correctamente.";
    } catch (error) {
      $("knowledge-feedback").textContent = error.message;
    } finally { button.disabled = false; }
  });
  loadBotKnowledge().catch(error => { $("knowledge-feedback").textContent = error.message; });
}

// Navegación simple por módulos; no cambia las operaciones existentes.
document.querySelectorAll("[data-admin-view]").forEach(link => {
  link.addEventListener("click", event => {
    event.preventDefault();
    const target = link.dataset.adminView;
    document.querySelectorAll("[data-admin-panel]").forEach(panel => panel.classList.toggle("hidden", panel.dataset.adminPanel !== target));
    document.querySelectorAll("[data-admin-view]").forEach(item => item.classList.toggle("active", item === link));
    const heading = $("view-heading");
    if (heading) heading.textContent = link.textContent.trim();
  });
});
