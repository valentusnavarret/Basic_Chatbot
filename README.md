# Basic Chatbot — CalcetinFixs

MVP multiempresa de asistentes virtuales con Groq, PostgreSQL/Supabase, demo web, panel administrativo y conexión opcional con WhatsApp Cloud API.

## Requisitos
- Node.js 20+ (recomendado 22).
- PostgreSQL/Supabase.
- Cuenta y API key de Groq.
- Para WhatsApp: Meta Business, WhatsApp Cloud API, número habilitado, token de acceso y App Secret.

## Variables de entorno
Configurar en `.env` local y en Render:

```env
PORT=3000
DATABASE_URL=postgresql://...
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

## Límites conocidos antes de escalar
Esta entrega es un MVP para primeras implementaciones controladas, no una plataforma SaaS multiusuario madura. El panel sigue teniendo un único administrador global; no existen usuarios/roles independientes por empresa, cobro integrado, cola durable de trabajos, notificaciones en tiempo real, monitoreo avanzado ni políticas legales completas. El límite de solicitudes del chat y de login es en memoria por instancia y no sustituye un rate limiter distribuido. Revisar privacidad, consentimiento, términos, retención, backups y obligaciones locales antes de incorporar datos de clientes.

## Render
Build Command: `npm install && npm run build`
Start Command: `npm start`
Health Check Path: `/health`
Agregar todas las variables anteriores en Render Environment. No configurar `PORT` manualmente si Render ya lo proporciona.
