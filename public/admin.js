const $ = (id) => document.getElementById(id);
const loginSection = $("login");
const dashboard = $("dashboard");
let businessCache = [], conversationCache = [], leadCache = [];
let selectedConversationId = null, activeFilter = "all", activeView = "overview";

async function api(path, options = {}) {
  const response = await fetch(path, { credentials: "same-origin", ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error?.formErrors?.join(", ") || data.error || `Error HTTP ${response.status}`);
  return data;
}
function escapeHtml(value) { return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function shortTime(value) { if (!value) return ""; const d = new Date(value); return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("es-AR", {hour:"2-digit",minute:"2-digit"}); }
function lastMessage(c) { return Array.isArray(c.messages) ? c.messages[c.messages.length - 1]?.content || "Sin mensajes" : "Sin mensajes"; }
function initials(value) { return String(value || "C").trim().slice(0,1).toUpperCase(); }
function showDashboard() { loginSection.classList.add("hidden"); dashboard.classList.remove("hidden"); }
function showLogin() { dashboard.classList.add("hidden"); loginSection.classList.remove("hidden"); }
function setView(view) {
  activeView = view;
  document.querySelectorAll(".view").forEach(el => el.classList.toggle("active", el.id === `view-${view}`));
  document.querySelectorAll(".nav-item").forEach(el => el.classList.toggle("active", el.dataset.view === view));
  const titles = {overview:"Resumen general",conversations:"Conversaciones",leads:"Potenciales clientes",businesses:"Empresas",knowledge:"Configuración de Negocio Demo"};
  $("page-title").textContent = titles[view] || "Administración";
  $("sidebar").classList.remove("open");
  if (view === "conversations") renderConversationList();
}
function handoffCategory(c) {
  const messages = Array.isArray(c.messages) ? c.messages : [];
  const lastAssistant = [...messages].reverse().find(m => m.role === "assistant");
  const content = String(lastAssistant?.content || "").toLowerCase();
  if (content.includes("solicitud de servicio") || content.includes("solicitud_compra_servicio")) return "purchase";
  if (content.includes("atención profesional") || content.includes("atencion profesional") || content.includes("atención humana") || content.includes("atencion humana")) return "human";
  return c.human_handoff ? "human" : "none";
}
function handoffLabel(c) {
  const category = handoffCategory(c);
  return category === "purchase" ? "Solicitud de compra/servicio" : category === "human" ? "Atención humana" : (c.channel === "whatsapp" ? "WhatsApp" : "Chat web");
}
function conversationRow(c, selected = false) {
  const channel = c.channel === "whatsapp" ? "WhatsApp" : "Web";
  const displayName = String(c.customer_name || "").trim() || c.customer_id;
  return `<button class="conversation-row ${selected ? "selected" : ""}" data-open-conversation="${escapeHtml(c.id)}"><span class="customer-avatar">${escapeHtml(initials(displayName))}</span><span class="row-main"><strong title="${escapeHtml(displayName)}">${escapeHtml(displayName)} · ${escapeHtml(c.business_name)}</strong><small title="${escapeHtml(lastMessage(c))}">${escapeHtml(lastMessage(c))}</small></span><span class="row-meta"><span>${shortTime(c.updated_at)}</span><span class="${c.human_handoff ? "state-tag human" : "channel-tag"}">${escapeHtml(handoffLabel(c))}</span></span></button>`;
}
function filteredConversations() {
  const query = ($("conversation-search")?.value || "").trim().toLowerCase();
  return conversationCache.filter(c => (activeFilter === "all" || (activeFilter === "human" && c.human_handoff && handoffCategory(c) === "human") || (activeFilter === "purchase" && c.human_handoff && handoffCategory(c) === "purchase")) &&
    (!query || `${c.customer_name || ""} ${c.customer_id} ${c.business_name} ${lastMessage(c)}`.toLowerCase().includes(query)));
}
function renderConversationList() {
  const list = filteredConversations();
  $("conversation-list").innerHTML = list.length ? list.map(c => conversationRow(c, c.id === selectedConversationId)).join("") : `<div class="empty-note">No hay conversaciones para mostrar.</div>`;
  $("inbox-count").textContent = list.length;
}
function renderMessages(c) {
  const messages = Array.isArray(c.messages) ? c.messages : [];
  const stream = $("message-stream");
  if (!stream) return;
  const previousCount = Number(stream.dataset.count || -1);
  if (previousCount === messages.length && stream.dataset.last === String(messages[messages.length - 1]?.content || "")) return;
  stream.innerHTML = messages.map(m => {
    const role = m.role === "human" ? "human" : (m.role === "user" || m.role === "customer" ? "customer" : "assistant");
    const label = role === "human" ? "Asesor" : role === "customer" ? "Cliente" : "Chatbot";
    return `<div class="message ${role}">${escapeHtml(m.content)}<small>${label}</small></div>`;
  }).join("") || `<div class="empty-note">Todavía no hay mensajes.</div>`;
  stream.dataset.count = String(messages.length); stream.dataset.last = String(messages[messages.length - 1]?.content || "");
  stream.scrollTop = stream.scrollHeight;
}
function renderSelectedConversation() {
  const c = conversationCache.find(item => item.id === selectedConversationId);
  if (!c) { $("chat-detail").innerHTML = `<div class="empty-chat"><div class="empty-chat-icon">◫</div><h2>Seleccioná una conversación</h2><p>El historial y las opciones de respuesta aparecerán acá.</p></div>`; return; }
  const activeReply = $("reply-form");
  if (activeReply && activeReply.contains(document.activeElement)) { renderMessages(c); return; }
  const displayName = String(c.customer_name || "").trim() || c.customer_id;
  $("chat-detail").innerHTML = `<header class="chat-header"><div class="chat-customer-identity"><strong>${escapeHtml(displayName)}</strong><div class="chat-customer-id"><small>${escapeHtml(c.customer_id)}</small><button type="button" class="copy-customer-id" data-copy-customer="${escapeHtml(c.customer_id)}" title="Copiar número o ID" aria-label="Copiar número o ID">⧉</button></div><small>${escapeHtml(c.business_name)} · ${c.channel === "whatsapp" ? "WhatsApp" : "Chat web"}</small></div><div class="chat-header-actions"><span class="${c.human_handoff ? "state-tag human" : "channel-tag"}">${c.human_handoff ? escapeHtml(handoffLabel(c)) + " activa" : "Atención automatizada"}</span>${c.human_handoff ? `<button class="btn ghost" data-resume="${escapeHtml(c.id)}">Reactivar bot</button>` : ""}</div></header><div id="message-stream" class="message-stream"></div><form id="reply-form" class="reply-box"><textarea name="message" maxlength="4000" placeholder="${c.human_handoff ? "Escribí una respuesta para el cliente…" : "Escribí para tomar la atención de esta conversación…"}" required></textarea><div class="reply-footer"><small>${c.human_handoff ? "Atención humana activa" : "Al enviar, la conversación pasará a atención humana"} · ${c.channel === "whatsapp" ? "WhatsApp" : "chat web"}.</small><button class="btn primary" type="submit">${c.human_handoff ? "Enviar respuesta ↗" : "Tomar y responder ↗"}</button></div></form>`;
  renderMessages(c);
  const replyForm = $("reply-form");
  if (replyForm) replyForm.addEventListener("submit", async event => {
    event.preventDefault(); const textarea = replyForm.elements.message; const message = textarea.value.trim(); if (!message) return;
    const submit = replyForm.querySelector("button[type=submit]"); submit.disabled = true; submit.textContent = "Enviando…";
    try { await api(`/api/admin/conversations/${encodeURIComponent(c.id)}/reply`, {method:"POST",body:JSON.stringify({message})}); textarea.value = ""; await loadData(true); }
    catch (error) { alert(error.message); }
    finally { if (submit.isConnected) { submit.disabled = false; submit.textContent = "Enviar respuesta ↗"; } }
  });
}
function renderConversations() {
  $("conversation-count").textContent = conversationCache.length;
  $("handoff-count").textContent = conversationCache.filter(c => c.human_handoff).length;
  $("nav-conversation-count").textContent = conversationCache.length;
  $("overview-conversations").innerHTML = conversationCache.length ? conversationCache.slice(0,6).map(c => conversationRow(c)).join("") : `<div class="empty-note">Todavía no hay conversaciones.</div>`;
  renderConversationList(); renderSelectedConversation();
}
function renderLeads() {
  $("lead-count").textContent = leadCache.length; $("nav-lead-count").textContent = leadCache.length;
  const html = leadCache.length ? leadCache.map(l => `<article class="lead-card"><span class="customer-avatar">${escapeHtml(initials(l.customer_name || l.customer_id))}</span><div class="lead-card-main"><strong>${escapeHtml(l.customer_name || l.customer_id)}</strong><p>${escapeHtml(l.business_name)} · ${escapeHtml(l.need || "Sin detalle")}</p><small>${l.created_at ? new Date(l.created_at).toLocaleString("es-AR") : ""}</small></div><button class="btn ghost" data-delete-lead="${escapeHtml(l.id)}">Quitar</button></article>`).join("") : `<div class="empty-note">No hay potenciales clientes registrados.</div>`;
  $("lead-list").innerHTML = html; $("overview-leads").innerHTML = leadCache.length ? leadCache.slice(0,5).map(l => `<article class="lead-card"><span class="customer-avatar">${escapeHtml(initials(l.customer_name || l.customer_id))}</span><div class="lead-card-main"><strong>${escapeHtml(l.customer_name || l.customer_id)}</strong><p>${escapeHtml(l.need || "Consulta comercial")}</p></div></article>`).join("") : `<div class="empty-note">No hay oportunidades registradas.</div>`;
}
function renderBusinesses() {
  $("business-count").textContent = businessCache.length;
  $("business-list").innerHTML = businessCache.length ? `<table><thead><tr><th>Empresa</th><th>Identificador</th><th>Estado</th><th>WhatsApp ID</th><th>Acciones</th></tr></thead><tbody>${businessCache.map(b => `<tr><td>${escapeHtml(b.name)}</td><td>${escapeHtml(b.slug)}</td><td><span class="${b.active ? "state-tag" : "state-tag human"}">${b.active ? "Activa" : "Inactiva"}</span></td><td>${escapeHtml(b.phone_number_id || "—")}</td><td><button class="btn ghost" data-edit-business="${escapeHtml(b.slug)}">Editar</button> <button class="btn ghost" data-toggle-business="${escapeHtml(b.slug)}" data-active="${b.active}">${b.active ? "Desactivar" : "Activar"}</button></td></tr>`).join("")}</tbody></table>` : `<div class="empty-note">Todavía no hay empresas registradas.</div>`;
}
const knowledgeFields = ["name","category","description","products_services","hours","address","payment_methods","human_contact","phone_number_id","objective","tone","company","services","prices","faq","contact","policies","instructions"];
async function loadKnowledge() {
  const data = await api("/api/admin/owner-knowledge");
  for (const key of knowledgeFields) { const field = document.querySelector(`[name="${key}"]`); if (field) field.value = data[key] || ""; } const businessPrices = document.querySelector(`[name="business_prices"]`); if (businessPrices) businessPrices.value = data.business_prices || ""; const knowledgePrices = document.querySelector(`[name="prices"]`); if (knowledgePrices) knowledgePrices.value = data.knowledge_prices || "";
  const updated = $("knowledge-updated"); if (updated) updated.textContent = data.updated_at ? `Última actualización: ${new Date(data.updated_at).toLocaleString("es-AR")}` : "Todavía no guardaste información.";
}
$("knowledge-form")?.addEventListener("submit", async event => {
  event.preventDefault(); const form = event.currentTarget; const button = form.querySelector('button[type="submit"]');
  const data = Object.fromEntries(new FormData(form).entries()); data.business_prices = data.business_prices || ""; data.phone_number_id = String(data.phone_number_id || "").trim() || null; button.disabled = true; button.textContent = "Guardando…";
  try { const saved = await api("/api/admin/owner-knowledge", {method:"PUT", body:JSON.stringify(data)}); $("knowledge-feedback").textContent = "Configuración de Negocio Demo guardada correctamente."; $("knowledge-updated").textContent = `Última actualización: ${new Date(saved.updated_at).toLocaleString("es-AR")}`; }
  catch (error) { $("knowledge-feedback").textContent = error.message; }
  finally { button.disabled = false; button.textContent = "Guardar información"; }
});

async function loadData(quiet = false) {
  if (!quiet) $("global-error").textContent = "";
  try {
    const [businesses, conversations, leads] = await Promise.all([api("/api/admin/businesses"),api("/api/admin/conversations"),api("/api/admin/leads")]);
    businessCache = businesses; conversationCache = conversations; leadCache = leads;
    renderBusinesses(); renderConversations(); renderLeads(); if (activeView === "knowledge") await loadKnowledge();
  } catch (error) {
    if (/Sesión|No autorizado/i.test(error.message)) showLogin(); else if (!quiet) $("global-error").textContent = error.message;
  }
}

document.addEventListener("click", async event => {
  const viewButton = event.target.closest("[data-view]");
  if (viewButton) { setView(viewButton.dataset.view); if (viewButton.dataset.view === "knowledge") loadKnowledge().catch(e => $("knowledge-feedback").textContent = e.message); return; }
  const button = event.target.closest("button"); if (!button) return;
  try {
    if (button.dataset.openConversation) { selectedConversationId = button.dataset.openConversation; setView("conversations"); renderConversationList(); renderSelectedConversation(); }
    if (button.dataset.filter) { activeFilter = button.dataset.filter; document.querySelectorAll(".filter-btn").forEach(b => b.classList.toggle("active",b === button)); renderConversationList(); }
    if (button.dataset.editBusiness) {
      const business = businessCache.find(item => item.slug === button.dataset.editBusiness); if (!business) return;
      const form = $("business-form"); for (const [key,value] of Object.entries(business)) { const field = form.elements.namedItem(key); if (field && "value" in field) field.value = value ?? ""; }
      setView("businesses"); $("business-feedback").textContent = `Editando ${business.name}. Guardá para aplicar los cambios.`; form.scrollIntoView({behavior:"smooth",block:"center"});
    }
    if (button.dataset.toggleBusiness) { await api(`/api/admin/businesses/${encodeURIComponent(button.dataset.toggleBusiness)}/active`,{method:"PATCH",body:JSON.stringify({active:button.dataset.active !== "true"})}); await loadData(); }
    if (button.dataset.resume) { if (!confirm("¿Reactivar las respuestas automáticas para esta conversación?")) return; await api(`/api/admin/conversations/${encodeURIComponent(button.dataset.resume)}/resume`,{method:"POST"}); await loadData(true); }
    if (button.dataset.copyCustomer) { await navigator.clipboard.writeText(button.dataset.copyCustomer); button.textContent = "✓"; setTimeout(() => { if (button.isConnected) button.textContent = "⧉"; }, 1200); }
    if (button.dataset.deleteLead) { if (!confirm("¿Quitar este potencial cliente de la lista? No se eliminará su conversación ni su historial.")) return; await api(`/api/admin/leads/${encodeURIComponent(button.dataset.deleteLead)}`,{method:"DELETE"}); await loadData(true); }
  } catch (error) { alert(error.message); }
});

$("login-form").addEventListener("submit", async event => {
  event.preventDefault(); const form = new FormData(event.currentTarget); const button = event.currentTarget.querySelector('button[type="submit"]');
  $("login-error").textContent = ""; button.disabled = true; button.textContent = "Ingresando…";
  const loginForm = event.currentTarget;
  try { await api("/api/admin/login",{method:"POST",body:JSON.stringify({username:form.get("username"),password:form.get("password")})}); loginForm.reset(); showDashboard(); await loadData(); }
  catch(error) { $("login-error").textContent = error.message; }
  finally { button.disabled = false; button.textContent = "Ingresar al panel"; }
});
$("logout").addEventListener("click",async()=>{await api("/api/admin/logout",{method:"POST"}).catch(()=>{});showLogin();});
$("refresh").addEventListener("click",()=>loadData());
$("conversation-search").addEventListener("input",renderConversationList);
$("mobile-menu").addEventListener("click",()=>$ ("sidebar").classList.toggle("open"));
$("reset-business-form").addEventListener("click",()=>{$("business-form").reset();$("business-feedback").textContent="Formulario limpio.";});
$("business-form").addEventListener("submit",async event=>{
  event.preventDefault(); const form=event.currentTarget; const data=Object.fromEntries(new FormData(form).entries()); data.phone_number_id=data.phone_number_id.trim()||null;
  const button=form.querySelector('button[type="submit"]'); button.disabled=true; button.textContent="Guardando…";
  try { await api("/api/admin/businesses",{method:"POST",body:JSON.stringify(data)}); $("business-feedback").textContent="Empresa guardada correctamente."; form.reset(); await loadData(true); }
  catch(error) { $("business-feedback").textContent=error.message; }
  finally {button.disabled=false;button.textContent="Guardar empresa";}
});
api("/api/admin/me").then(()=>{showDashboard();return loadData();}).catch(showLogin);
window.setInterval(()=>{if(!dashboard.classList.contains("hidden")&&!document.hidden)loadData(true);},5000);

$("clear-knowledge")?.addEventListener("click", async () => { if (!confirm("¿Eliminar todo el conocimiento adicional? Los datos principales del negocio se conservarán.")) return; try { await api("/api/admin/owner-knowledge", {method:"DELETE"}); for (const key of ["company","services","prices","faq","contact","policies","instructions"]) { const field=document.querySelector(`[name="${key}"]`); if(field) field.value=""; } $("knowledge-feedback").textContent="Conocimiento adicional eliminado."; } catch(error) { $("knowledge-feedback").textContent=error.message; } });
