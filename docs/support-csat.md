# Encuestas de satisfacción de soporte

Las nuevas transiciones a `RESUELTO` registradas en `support_private.messages`
crean una encuesta y una invitación en una transacción. No se generan encuestas
retroactivas ni al guardar otra respuesta sin cambiar el estado resuelto.

El worker existente de Soporte envía la invitación al solicitante. La encuesta
queda `PENDIENTE` hasta que SMTP acepta el mensaje; entonces pasa a `ENVIADA`.
Los siete días naturales se cuentan desde esa aceptación, en la zona del
calendario de Soporte. El recordatorio corresponde al tercer día hábil posterior,
excluyendo feriados, a la misma hora laboral del envío (o al inicio de jornada
si se envió fuera del horario). Se omite si ya respondió, reabrió o venció.

El enlace `/encuesta/{token}?nota=N` es público y no requiere sesión. Abrirlo solo
consulta y preselecciona la nota. Confirmar hace un POST, bloquea la encuesta y
registra una única respuesta. Comentario opcional, máximo 500 caracteres. Los
enlaces respondidos muestran agradecimiento y no admiten cambios.

Reabrir invalida los enlaces y trabajos pendientes del ciclo anterior. Las
calificaciones se conservan en el historial. Al resolver de nuevo se crea otra
encuesta. La consulta de notas, comentarios y entregas está protegida por el
guard de administración de Soporte; el solicitante público ve solo los datos
mínimos de su invitación. Las tablas privadas no tienen acceso directo.

## Configuración y operación

- Se reutilizan `SMTP_*`, `EMAIL_NOTIFICATIONS_ENABLED` y la URL pública común
  (`GENTIA_APP_URL`, `APP_BASE_URL`, `NEXO_APP_URL` o `RAILWAY_PUBLIC_DOMAIN`).
- `CSAT_TOKEN_SECRET` permite fijar una clave exclusiva. Si no está configurada,
  se usa la clave de servicio del backend con separación de propósito HMAC.
  No debe exponerse al navegador ni cambiarse durante encuestas activas.
- El UUID aleatorio de cada encuesta y HMAC generan un token impredecible. Solo
  se persiste su hash SHA-256; invitación y recordatorio regeneran el mismo token.
  Cambiar la clave no invalida enlaces ya enviados, pero impide regenerarlos para
  recordatorios existentes, que se omiten. Las nuevas encuestas usan la nueva clave.
- El historial del caso muestra los errores y entregas sin confirmar. Los fallos
  SMTP explícitos se intentan hasta tres veces con espera de cinco minutos. Los
  resultados inciertos no se reenvían automáticamente para evitar duplicados.
- La página y el API usan `no-store` y `no-referrer`. El API valida origen, tamaño,
  datos y límite de solicitudes. La telemetría normaliza el token en la ruta.

## Indicadores

El tablero respeta sus filtros por fecha de creación del caso, sociedad, área,
categoría, responsable y prioridad. El PDF mensual usa los casos creados en el
mes y las respuestas registradas hasta su corte. Cada caso aporta su última
respuesta, incluso si fue reabierto; las encuestas sin respuesta no equivalen a cero.

- CSAT: casos con última nota 4 o 5 / casos con calificación.
- Promedio: promedio de la última nota por caso, de 1 a 5.
- Participación: casos con respuesta / casos que recibieron una invitación.
- La distribución cuenta casos por su última nota, sin duplicar reaperturas.

Pruebas: `support-csat-sql.test.mjs`, `support-csat-service.test.mjs`,
`support-csat-ui.test.mjs` y la prueba de tablero existente. Todas usan datos y
transportes sintéticos; no resolver casos reales para probar el envío.
