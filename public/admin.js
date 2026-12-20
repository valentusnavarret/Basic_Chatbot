const $ = (id) => document.getElementById(id);
const loginSection = $("login");
const dashboard = $("dashboard");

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

async function loadData() {
  $("global-error").textContent = "";

  try {
    const [businesses, conversations, leads] = await Promise.all([
      api("/api/admin/businesses"),
      api("/api/admin/conversations"),
      api("/api/admin/leads")
    ]);

    $("business-count").textContent = businesses.length;
    $("conversation-count").textContent = conversations.length;
    $("handoff-count").textContent =
      conversations.filter(x => x.human_handoff).length;
    $("lead-count").textContent = leads.length;

    $("business-list").innerHTML = businesses.length
      ? `<table>
          <thead>
            <tr>
              <th>Empresa</th>
              <th>Identificador</th>
              <th>Estado</th>
              <th>WhatsApp ID</th>
            </tr>
          </thead>
          <tbody>
            ${businesses.map(b => `
              <tr>
                <td>${escapeHtml(b.name)}</td>
                <td>${escapeHtml(b.slug)}</td>
                <td>${b.active ? "Activa" : "Inactiva"}</td>
                <td>${escapeHtml(b.phone_number_id || "—")}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>`
      : `<p class="muted">Todavía no hay empresas registradas.</p>`;

    $("conversation-list").innerHTML = conversations.length
      ? conversations.slice(0, 12).map(c => {
          const last = Array.isArray(c.messages)
            ? c.messages[c.messages.length - 1]?.content
            : "";

          return `
            <div class="item">
              <strong>
                ${escapeHtml(c.business_name)} ·
                ${escapeHtml(c.customer_id)}
              </strong>
              <small>${escapeHtml(last || "Sin mensajes")}</small>
              <span class="badge">
                ${c.human_handoff
                  ? "Requiere atención humana"
                  : "Automatizada"}
              </span>
            </div>`;
        }).join("")
      : `<p>No hay conversaciones todavía.</p>`;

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

    loginForm.reset();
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

    businessForm.reset();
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