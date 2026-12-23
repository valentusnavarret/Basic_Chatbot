# Basic Chatbot — CalcetinFixs

MVP multiempresa de asistentes virtuales con Claude (Anthropic) como proveedor principal y Groq como respaldo, PostgreSQL/Supabase, demo web, panel administrativo y conexión opcional con WhatsApp Cloud API.

## Requisitos
- Node.js 20+ (recomendado 22).
- PostgreSQL/Supabase.
- Cuenta y API key de Anthropic para Claude. Groq es opcional como respaldo.
- Para WhatsApp: Meta Business, WhatsApp Cloud API, número habilitado, token de acceso y App Secret.

## Variables de entorno
Configurar en `.env` local y en Render:

```env
PORT=3000
DATABASE_URL=postgresql://...
ANTHROPIC_API_KEY=...
ANTHROPIC_MODEL=claude-sonnet-5-5
GROQ_API_KEY=...
GROQ_MODEL=openai/gpt-oss-120b
ADMIN_USERNAME=admin
ADMIN_PASSWORD_HASH=scrypt$...
ADMIN_SESSION_SECRET=clave_aleatoria_larga
WEBHOOK_VERIFY_TOKEN=token_de_verificacion_aleatorio
META_ACCESS_TOKEN=
META_APP_SECRET=
META_GRAPH_VERSION=v23.0
```

Generar hash de contraseña:

```bash
node scripts/hash-password.mjs "CONTRASEÑA_LARGA_Y_UNICA"
```

Generar secreto de sesión:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Nunca subir `.env` al repositorio ni compartir secretos.


## Proveedor de IA: Anthropic Claude
- Claude se utiliza como proveedor principal cuando `ANTHROPIC_API_KEY` está configurada.
- Modelo predeterminado: `claude-sonnet-5-5`; se puede cambiar con `ANTHROPIC_MODEL`.
- La integración utiliza la API HTTPS oficial de Anthropic mediante `fetch` de Node.js; no requiere agregar un SDK adicional.
- Groq se conserva como respaldo de compatibilidad si no está configurada la clave de Anthropic. Si Anthropic está configurado, las solicitudes van a Claude.
- Configurar `ANTHROPIC_API_KEY` y, opcionalmente, `ANTHROPIC_MODEL` tanto en el `.env` local como en Environment de Render. Nunca subir claves al repositorio.

## Base de datos
1. Ejecutar `sql/001_init.sql` en Supabase si es una base nueva.
2. Ejecutar `sql/002_production_mvp.sql` para agregar deduplicación de mensajes entrantes e índices.

## Instalar, compilar y ejecutar

```bash
npm install
npm run typecheck
npm run build
npm start
```

Desarrollo: `npm run dev`.

## URLs
- Web comercial: `/`
- Panel de CalcetinFixs: `/admin`
- Salud: `/health`

## Panel
El administrador puede crear empresas, consultar conversaciones y leads, activar/desactivar empresas, responder manualmente a chats de WhatsApp y reactivar el bot.

En conversaciones web, el panel guarda una respuesta manual en el historial, pero no existe entrega en tiempo real al navegador del visitante. La respuesta por WhatsApp requiere `phone_number_id` y credenciales Meta válidas.

## WhatsApp Cloud API
- Webhook URL: `https://TU-DOMINIO/webhook`
- Verify token: `WEBHOOK_VERIFY_TOKEN`
- Configurar `META_APP_SECRET` para validar `X-Hub-Signature-256`.
- Configurar `META_ACCESS_TOKEN` válido.
- Guardar el `phone_number_id` correcto en la empresa.
- Suscribir el webhook al campo `messages`.

El webhook verifica la firma y registra IDs de mensajes para evitar procesarlos más de una vez. Ejecutar primero la migración SQL 002. La respuesta a mensajes está sujeta a las ventanas y políticas vigentes de WhatsApp/Meta.


## Identidad y experiencia del representante virtual
- El asistente se presenta como chatbot de la empresa y no finge ser una persona.
- Prioriza responder la consulta actual con información autorizada y demuestra el valor del servicio mediante una buena atención, sin convertir cada turno en una invitación comercial.
- No diseña soluciones, no cotiza, no negocia ni cobra. Las necesidades personalizadas se explican en términos generales y se derivan al equipo humano solo si el cliente acepta expresamente.
- Si el cliente manifiesta molestia o señala una repetición, el asistente debe reconocerlo, disculparse brevemente y cambiar de enfoque, sin citar políticas internas ni insistir con la derivación.
- Las respuestas habituales se mantienen breves (una a tres frases). Se intenta reformular borradores similares a respuestas recientes y acortar respuestas desproporcionadas.
- La detección de interés comercial puede registrar una oportunidad en leads, pero no activa por sí sola la derivación humana. La transferencia requiere solicitud directa del cliente o aceptación explícita de una oferta de derivación.

## Comportamiento de mensajes salientes y reinicios
- El inicio del servidor no envía mensajes a clientes. `start()` solo valida la configuración, comprueba la base de datos y abre el puerto HTTP.
- En WhatsApp, el bot responde únicamente al recibir un mensaje entrante de texto válido por el webhook de Meta. Los eventos de estado y los reinicios no generan saludos.
- Las únicas salidas que no responden a un mensaje nuevo del cliente son acciones manuales del administrador desde el panel (responder o usar “Reactivar bot”). La reactivación envía un aviso deliberado; ninguna de esas acciones ocurre por reinicio.
- En el chat web de demostración se muestra un saludo visual cuando todavía no hay historial. Es un mensaje de interfaz, no un envío iniciado por el servidor ni un mensaje de WhatsApp.

## Preparación para mensajes programados (funcionalidad futura)
Actualmente no existe un programador de mensajes, ni se envían promociones periódicas. La atención permanece reactiva: responde a mensajes entrantes y a acciones manuales del administrador.

La arquitectura debe mantener separada la futura mensajería saliente de la atención reactiva. Si se incorpora a pedido de una empresa, se implementará como un módulo independiente de campañas/avisos programados, con:
- campañas y mensajes guardados por empresa, nunca compartidos entre negocios;
- fecha, hora y zona horaria configurables, incluyendo recurrencias;
- aprobación/activación explícita por un administrador y posibilidad de pausar/cancelar;
- destinatarios con consentimiento y registro de bajas;
- validación de que la promoción/contenido siga vigente antes del envío;
- cola durable, control de reintentos e idempotencia para evitar duplicados tras reinicios;
- respeto de las reglas del canal. En WhatsApp, los mensajes iniciados por la empresa fuera de la ventana de atención aplicable pueden requerir plantillas aprobadas por Meta y consentimiento del destinatario.

No se debe implementar un `setInterval` en memoria como programador de producción: los reinicios podrían perder tareas o duplicar envíos. La futura función deberá apoyarse en registros persistentes en PostgreSQL y un worker/cola que pueda recuperarse después de reinicios.

## Límites conocidos antes de escalar
Esta entrega es un MVP para primeras implementaciones controladas, no una plataforma SaaS multiusuario madura. El panel sigue teniendo un único administrador global; no existen usuarios/roles independientes por empresa, cobro integrado, cola durable de trabajos, notificaciones en tiempo real, monitoreo avanzado ni políticas legales completas. El límite de solicitudes del chat y de login es en memoria por instancia y no sustituye un rate limiter distribuido. Revisar privacidad, consentimiento, términos, retención, backups y obligaciones locales antes de incorporar datos de clientes.

## Render
Build Command: `npm install && npm run build`
Start Command: `npm start`
Health Check Path: `/health`
Agregar todas las variables anteriores en Render Environment. No configurar `PORT` manualmente si Render ya lo proporciona.


## Migración 005 — separación de Negocio Demo

Antes de desplegar esta versión, ejecutar `sql/005_demo_business_separation.sql` en la base PostgreSQL. Esta migración marca el registro actual `demo`/`Negocio Demo` como configuración interna y lo excluye del listado de Empresas. Sus conversaciones y leads conservan el mismo `business_id`. La pestaña Configuración de Negocio Demo administra sus datos principales y su conocimiento adicional.
