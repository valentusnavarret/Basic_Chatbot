# ChatbotWSP Universal — MVP

Base inicial para un asistente multiempresa con:
- Motor conversacional con OpenAI Responses API.
- PostgreSQL para negocios y conversaciones.
- Demo web pública.
- Webhook de WhatsApp Cloud API.
- API administrativa protegida por `ADMIN_API_KEY`.

## Importante sobre el alcance
Este repositorio es un **MVP inicial para pruebas y publicación de una demo**, no una plataforma SaaS lista para vender a escala. Antes de producción se deben añadir autenticación real del panel, límites de uso por cliente, protección contra abuso, deduplicación de webhooks, políticas de privacidad, registro/observabilidad y pruebas de carga. La derivación humana actual marca la conversación y comunica el contacto configurado; no es una bandeja de agentes en vivo.

## Requisitos
- Node.js 22 o superior.
- PostgreSQL (Supabase sirve).
- Clave de OpenAI API.
- Para WhatsApp: aplicación Meta, WABA, número, token y `phone_number_id`.

## Puesta en marcha
1. Copiar `.env.example` a `.env` y completar variables.
2. Crear una base PostgreSQL y ejecutar `sql/001_init.sql`.
3. Instalar dependencias: `npm install`.
4. Desarrollo local: `npm run dev`.
5. Abrir `http://localhost:3000`.

## Crear el negocio demo
Con el servidor activo, ejecutar (reemplazando la clave):
```bash
curl -X POST http://localhost:3000/api/admin/businesses \
  -H "Content-Type: application/json" \
  -H "x-admin-key: TU_ADMIN_API_KEY" \
  -d '{
    "slug":"demo",
    "name":"Negocio de demostración",
    "category":"Comercio",
    "description":"Tienda de ejemplo para probar ChatbotWSP.",
    "products_services":"Ofrecemos productos y asesoramiento.",
    "prices":"Los precios se confirman con el equipo.",
    "hours":"Lunes a viernes de 9 a 18.",
    "address":"Completar dirección de prueba.",
    "payment_methods":"Efectivo y transferencia (demo).",
    "human_contact":"WhatsApp del negocio: completar número",
    "objective":"Responder consultas y captar potenciales clientes",
    "tone":"Cercano y profesional"
  }'
```
Abrir la página principal y probar el chat.

## WhatsApp Cloud API
- Configurar URL pública HTTPS: `https://TU-DOMINIO/webhook`.
- Token de verificación: el valor de `WEBHOOK_VERIFY_TOKEN`.
- Suscribir el campo `messages`.
- Guardar `phone_number_id` del negocio en su ficha mediante `POST /api/admin/businesses`.
- Configurar `META_ACCESS_TOKEN` con un token válido.

El endpoint POST responde HTTP 200 antes de procesar el mensaje. Para un despliegue real, añadir una cola durable y deduplicación por ID de mensaje: Meta puede reenviar notificaciones.

## Endpoints
- `GET /health`
- `GET /webhook` (verificación Meta)
- `POST /webhook` (mensajes Meta)
- `POST /api/chat/:slug` (demo web)
- `GET /api/admin/businesses` (requiere `x-admin-key`)
- `POST /api/admin/businesses` (requiere `x-admin-key`)
- `GET /api/admin/leads` (requiere `x-admin-key`)

## Despliegue
Desplegar como servicio Node en Render u otro hosting. Definir variables de entorno, ejecutar `npm install && npm run build` y como comando de inicio `npm start`. No subir `.env` ni claves al repositorio.
