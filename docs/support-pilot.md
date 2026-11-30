# Soporte de Gentia: piloto de Administrador

El menú **Soporte → Casos de soporte** permite crear un caso, consultar los propios y atender la bandeja compartida. **Soporte → Áreas y categorías** permite agregar, editar o inactivar elementos de los catálogos. El piloto requiere una sesión válida, subsidiaria autorizada y el rol activo Administrador; conceder un permiso de matriz a otro rol no abre el piloto.

## Flujo del usuario

1. Seleccione la subsidiaria. El país se completa desde esa subsidiaria.
2. Seleccione área, categoría y prioridad; complete asunto y descripción. Nombre y correo se obtienen del usuario conectado.
3. Puede adjuntar hasta tres archivos de 5 MB por envío: PDF, PNG, JPG, DOCX, XLSX, TXT o CSV.
4. Al guardar se asigna un número `GNT-SOP-0000001`. Se registran dos avisos: confirmación al solicitante y notificación al responsable de soporte, inicialmente `danny.valderrama@grupostt.com`.
5. Desde el detalle se descargan adjuntos, consultan respuestas y responde indicando **En proceso**, **Esperando al solicitante** o **Resuelto**. Una nueva respuesta con estado En proceso permite reabrir un caso resuelto. Las respuestas notifican al solicitante; si responde otra persona, también se avisa al responsable.

Los correos incluyen un enlace al caso protegido por el inicio de sesión de Gentia. Las respuestas deben registrarse desde el módulo; responder al correo no incorpora un mensaje al historial.

## Persistencia y avisos

La migración `20261130223842_gentia_support_pilot.sql` crea las tablas en `support_private`, seis categorías y las 22 áreas proporcionadas. Los casos conservan una copia de sus nombres históricos. No hay borrado de casos ni de respuestas.

Los archivos se guardan en el bucket privado `gentia-support`. El servidor autoriza cada descarga consultando el caso antes de recuperar el archivo. No se exponen rutas de almacenamiento en el detalle. El tamaño HTTP de 23 MB se aplica únicamente a crear y responder; el límite individual sigue siendo 5 MB.

Los avisos se encolan en la misma transacción que el caso o respuesta. El proceso utiliza la configuración SMTP existente de Gentia y `EMAIL_NOTIFICATIONS_ENABLED=true`. Si el correo está desactivado, los casos permanecen disponibles y los avisos quedan pendientes. El detalle muestra el estado de los avisos. Un rechazo SMTP conocido se reintenta hasta tres veces; un resultado incierto requiere revisar SMTP antes de reenviar para evitar duplicados.

Las solicitudes de creación y respuesta utilizan un UUID persistente durante los reintentos. Las respuestas verifican la versión del caso para evitar sobrescribir un cambio concurrente. Las cargas incompletas pueden dejar objetos privados sin referencia; una conciliación posterior debe conservar cualquier objeto que sí esté referenciado.

## Validación

Ejecutar `npm run test:support`. Las pruebas cubren permisos en SQL, subsidiarias, identidad, país, catálogos, adjuntos privados, reintentos, estados y reapertura, concurrencia, cola de correo, transporte SMTP simulado y flujo completo de interfaz en escritorio y móvil. No crean casos reales ni envían correos reales.

Para una siguiente etapa: definir responsables por categoría, tiempos de atención por prioridad, recordatorios de casos pendientes e indicadores de atención. Antes de abrir otros roles, mantener las comprobaciones de sesión y autoría y ajustar las operaciones para que cada solicitante vea sus propios casos mientras los responsables atienden los asignados.
