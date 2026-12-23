# Cambios del panel de administración

## Migración obligatoria
En Supabase > SQL Editor, ejecutar una sola vez el contenido de `sql/004_owner_bot_knowledge.sql`.

## Qué cambia
- Se conserva como base el panel rediseñado recibido.
- Se corrige el reset del formulario de login guardando la referencia al formulario antes del `await`.
- Empresas conserva su configuración independiente por registro (slug/id) y no se mezcla con el conocimiento institucional.
- “Información de nuestro bot” ahora permite editar y guardar por separado empresa, servicios, precios, FAQ, contacto, políticas e instrucciones.
- Esa información se guarda en `owner_bot_knowledge`, una tabla exclusiva de CalcetinFixs, y se incorpora al prompt solo cuando el negocio activo tiene slug `calcetinfixs`.
- El conocimiento institucional no se comparte con empresas clientes.

## Prueba local
1. Conservar el `.env` actual.
2. Ejecutar `npm ci`.
3. Ejecutar `npm run build`.
4. Ejecutar `npm start`.
5. Ingresar al panel, abrir “Información de nuestro bot”, guardar un texto de prueba y verificar que persista al recargar.
6. Registrar dos empresas de prueba con datos diferentes y verificar que cada registro conserve su propia información.

No se crea ni automatiza ningún chatbot al guardar una empresa.

## Ajustes de conversación comercial y recepción de mensajes

- El estilo comercial de Negocio Demo ahora prioriza la venta consultiva: escucha el rubro, conecta un beneficio confirmado con un ejemplo específico y formula como máximo una pregunta útil.
- Se eliminó el límite rígido de 90 caracteres por burbuja. El separador agrupa oraciones completas con un umbral orientativo de 220 caracteres; nunca corta una oración para ajustarla al tamaño.
- Las respuestas pueden extenderse cuando la claridad lo requiere, evitando tanto los bloques largos como los mensajes telegráficos.
- WhatsApp agrupa mensajes consecutivos del mismo contacto durante 1,8 segundos (con un máximo de espera de 4,5 segundos desde el primer mensaje) y los procesa como un único turno. Esto evita varias llamadas al modelo y respuestas separadas para fragmentos que el cliente envió seguidos.
- Los lotes se procesan en secuencia por contacto para evitar que dos respuestas simultáneas compitan por actualizar la misma conversación. Se conserva la deduplicación de eventos de Meta y la ventana de autorización de cinco minutos.
- La recepción del webhook se confirma a Meta sin esperar la generación de Claude; el procesamiento continúa en segundo plano.

Nota operativa: el agrupamiento de WhatsApp usa memoria del proceso. En caso de reinicio de la instancia durante la breve ventana de agrupamiento, ese lote pendiente podría perderse. Para una cola durable entre reinicios o múltiples instancias, el siguiente paso sería trasladar el buffer a una cola persistente en PostgreSQL/Redis.

## Corrección de despliegue: separación de Negocio Demo

Si el panel muestra `column "is_demo" does not exist`, la migración SQL 005 todavía no fue ejecutada en la base de datos conectada a Render. Antes de desplegar esta versión, abrí Supabase → SQL Editor, ejecutá el contenido completo de `sql/005_demo_business_separation.sql` y comprobá que la consulta final devuelva una fila con `is_demo = true`. No alcanza con subir el archivo SQL al repositorio: PostgreSQL no ejecuta migraciones automáticamente.

La migración agrega la columna, marca el registro existente de Negocio Demo y crea un índice único parcial. No elimina empresas, conversaciones ni leads.

## Ajustes conversacionales

- La IA ya no debe decir que registró, derivó o notificó una consulta por iniciativa propia. La confirmación de derivación solo se emite desde el flujo del sistema cuando existe aceptación explícita.
- Si el cliente expresa interés y pregunta el precio en el mismo mensaje, se responde primero el precio autorizado; no se interpreta esa frase como aceptación de derivación.
- Se refuerza la venta consultiva con ejemplos del rubro, sin prometer capacidades no confirmadas (por ejemplo, consulta de stock en tiempo real).
