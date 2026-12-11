# Orden de los correos al resolver un caso

El aviso de resolución al solicitante conserva su envío inmediato. La invitación
CSAT se habilita tres minutos después de que SMTP acepta ese aviso, identificado
por el caso y el `request_id` del mensaje que registró la resolución.

La cola comprueba el destinatario solicitante, el estado `ENVIADO` y `sent_at`.
Un correo de otro evento o al responsable no libera la encuesta. Mientras el
aviso esté pendiente, en error o incierto, la invitación espera sin consumir
intentos. La comprobación se repite al tomar y preparar el trabajo.

El envío ocurre en el siguiente ciclo del procesador después de esos tres
minutos; no se mantiene un proceso dormido ni un temporizador en memoria.
La recepción final depende del proveedor de correo del destinatario.

Una reapertura sigue anulando la encuesta previa y una nueva resolución espera
su propio aviso. Los siete días de vigencia y el recordatorio único a los tres
días hábiles siguen calculándose desde el envío de la encuesta.
