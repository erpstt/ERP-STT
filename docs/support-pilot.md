# Soporte de Gentia

El menú **Soporte → Casos de soporte** está disponible para todos los roles. Cada usuario activo con sesión, rol asignado y subsidiaria autorizada puede crear casos y consultar únicamente los que ha registrado, con su estado, responsable, respuestas y adjuntos. Es un acceso personal incluido en todos los roles, sin necesidad de conceder permisos en la matriz. No concede acceso a módulos financieros ni a casos de otras personas.

El rol activo **Administrador** conserva la bandeja compartida, el dashboard, la atención y reasignación de casos, **Áreas y categorías** y **Tiempos y avisos**. Las reglas de autorización se aplican en la base de datos y el servidor, incluso si se intenta llamar directamente a una operación o cambiar el identificador del caso. Los archivos siguen siendo privados y requieren acceso al caso antes de descargarse.

En **Áreas y categorías**, cada elemento muestra su cantidad de casos asociados. **Eliminar** está disponible únicamente para Administrador y para elementos sin casos, activos o inactivos, con confirmación antes del envío. Un caso resuelto también cuenta como uso: esos elementos se pueden editar o inactivar, pero no eliminar. El servidor vuelve a comprobar las referencias y la revisión del elemento al confirmar; las claves foráneas y el bloqueo de fila evitan borrar un elemento mientras se le asocia un caso. La eliminación no borra casos, mensajes ni su historial. La migración `20261201213251_support_unused_catalog_deletion.sql` añade esta operación; no elimina registros existentes al desplegarse.

## Flujo del usuario

1. Seleccione la subsidiaria. La lista se actualiza cada vez que abre un caso nuevo y muestra únicamente las empresas activas asignadas a su usuario, incluido Administrador. El país se completa desde esa subsidiaria; el servidor también comprueba el acceso al enviar el caso.
2. Seleccione área, categoría y prioridad; complete asunto y descripción. Las prioridades se presentan como **Baja, Media y Alta**, con Media seleccionada inicialmente. Nombre y correo se obtienen del usuario conectado.
3. Puede adjuntar hasta tres archivos de 5 MB por envío: PDF, PNG, JPG, DOCX, XLSX, TXT o CSV. Use **Seleccionar archivos**, agregue más archivos en otra selección o arrástrelos al área de adjuntos. La lista muestra nombre y tamaño; puede quitar archivos antes de enviar. Los archivos vacíos, formatos no permitidos y selecciones que superen los límites se rechazan conservando los archivos válidos que ya seleccionó. El mismo control se utiliza al responder un caso.
4. Al guardar se asigna un número `GNT-SOP-0000001`. Se registran dos avisos: confirmación al solicitante y notificación al responsable de soporte, inicialmente `danny.valderrama@grupostt.com`.
5. Desde **Mis casos**, abra el detalle para consultar el estado y las respuestas, descargar adjuntos o enviar información al equipo. Al responder un caso **Nuevo** o **En proceso**, conserva ese estado. Al enviar información solicitada en **Esperando al solicitante**, se reanuda la atención; al responder un caso **Resuelto**, se reabre en **En proceso**. Los usuarios no seleccionan el estado ni cambian el responsable. El equipo Administrador sí puede responder indicando **En proceso**, **Esperando al solicitante** o **Resuelto**. Se conservan las notificaciones automáticas existentes.

La migración `20261201005415_open_support_requester_access.sql` habilita el acceso personal. La identidad proviene de la sesión vigente y cada consulta, respuesta y adjunto se limita al solicitante. Cambiar de rol no permite recuperar respuestas administrativas anteriores a casos de otros usuarios. Los datos de configuración, responsables disponibles y registros de entrega de correo quedan reservados a Administrador. Las pruebas cubren todos los roles, aislamiento entre solicitantes, acceso directo a funciones, menús reales de Vue, estados y reapertura, adjuntos e interfaz móvil.

Los correos incluyen un enlace al caso protegido por el inicio de sesión de Gentia. Las respuestas deben registrarse desde el módulo; responder al correo no incorpora un mensaje al historial.

El formulario de creación organiza solicitud, solicitante, detalle y archivos en tarjetas adaptables. `support-case-form.css` mantiene el encabezado y el pie visibles mientras se recorre el contenido en pantallas pequeñas. `support-attachments.js` utiliza el selector de archivos del navegador y arrastrar/soltar; sincroniza el listado visible con el `FileList` que lee el envío existente. Selecciones repetidas del mismo archivo se omiten, los archivos inválidos no sustituyen la selección válida y abrir un caso nuevo limpia la selección anterior. La validación y autorización del servidor siguen siendo obligatorias.

Los diálogos de Soporte marcan temporalmente su iframe con `data-gentia-dialog-open`. La barra del ERP oculta la campana flotante mientras el diálogo está abierto para que no tape los botones del formulario. Al cerrar los diálogos o salir de la página, la campana vuelve a estar disponible; sus avisos y datos no se modifican.

Los correos muestran el nombre completo y el correo de la persona asignada. El solicitante ve el bloque **Le atenderá**, **Primer contacto del equipo** (fecha prevista para recibir la primera respuesta) y **Fecha objetivo de solución** (plazo previsto para resolver la solicitud), con explicaciones y una zona horaria legible. Las fechas se calculan con las reglas laborales existentes. Al esperar información, se explica la pausa sin mostrar un vencimiento de solución desactualizado; al resolver, se muestra el resultado sin fechas futuras de atención. Los avisos internos usan textos dirigidos al equipo de soporte.

La migración `20261201003512_clarify_support_email_messages.sql` incorpora el nombre desde los usuarios del sistema al crear los avisos. Se conserva la identidad asignada al momento del evento; para avisos antiguos pendientes, el proceso completa el nombre disponible al reclamarlos. No reenvía correos ya enviados ni modifica los destinatarios o plazos de los casos.

## Persistencia y avisos

La migración `20261130223842_gentia_support_pilot.sql` crea las tablas en `support_private`, seis categorías y las 22 áreas proporcionadas. Los casos conservan una copia de sus nombres históricos. No hay borrado de casos ni de respuestas.

Los archivos se guardan en el bucket privado `gentia-support`. El servidor autoriza cada descarga consultando el caso antes de recuperar el archivo. No se exponen rutas de almacenamiento en el detalle. El tamaño HTTP de 23 MB se aplica únicamente a crear y responder; el límite individual sigue siendo 5 MB.

Los avisos se encolan en la misma transacción que el caso o respuesta. El proceso utiliza la configuración SMTP existente de Gentia y `EMAIL_NOTIFICATIONS_ENABLED=true`. Si el correo está desactivado, los casos permanecen disponibles y los avisos quedan pendientes. El detalle muestra el estado de los avisos. Un rechazo SMTP conocido se reintenta hasta tres veces; un resultado incierto requiere revisar SMTP antes de reenviar para evitar duplicados.

Las solicitudes de creación y respuesta utilizan un UUID persistente durante los reintentos. Las respuestas verifican la versión del caso para evitar sobrescribir un cambio concurrente. Las cargas incompletas pueden dejar objetos privados sin referencia; una conciliación posterior debe conservar cualquier objeto que sí esté referenciado.

## Validación

Ejecutar `npm run test:support`. Las pruebas cubren permisos en SQL, subsidiarias, identidad, país, catálogos, adjuntos privados, reintentos, estados y reapertura, concurrencia, cola de correo, transporte SMTP simulado y flujo completo de interfaz en escritorio y móvil. No crean casos reales ni envían correos reales.

## Horarios, responsables y recordatorios

La pestaña **Tiempos y avisos** permite editar el responsable general, zona horaria, días laborales, inicio y fin de jornada, días no laborables y reglas por prioridad. La configuración inicial aprobada es lunes a viernes, 08:00 a 17:00, hora de Costa Rica:

| Prioridad | Primera respuesta | Resolución |
| --- | --- | --- |
| Alta | 4 horas laborales | 24 horas laborales |
| Media | 8 horas laborales | 48 horas laborales |
| Baja | 24 horas laborales | 120 horas laborales |

Los feriados se agregan manualmente en Días no laborables. Los plazos y el calendario se copian al crear el caso: cambiar la configuración se aplica a nuevos casos, conservando los compromisos de los existentes. El primer mensaje del responsable o de otro administrador distinto del solicitante registra la primera respuesta. Los mensajes del solicitante no la acreditan, salvo cuando el solicitante es también el responsable del caso.

**Esperando al solicitante** pausa el plazo de resolución. Al retomar la atención, el vencimiento se desplaza por las horas laborales transcurridas en pausa. Al reabrir un caso resuelto comienza un nuevo plazo de resolución con las reglas originales del caso; se conserva la fecha de su primera respuesta.

En **Áreas y categorías**, cada categoría puede tener un responsable activo que tenga asignado el rol Administrador durante el piloto. Sin responsable específico se usa el general. Si el responsable de una categoría deja de estar disponible, los nuevos casos usan el general. La asignación de una categoría se aplica a nuevos casos. El detalle permite reasignar uno existente, conserva sus plazos, registra quién hizo el cambio y avisa al solicitante y al nuevo responsable. La bandeja permite filtrar por responsable y muestra los plazos y casos vencidos.

Los recordatorios iniciales avisan al responsable una hora laboral antes del vencimiento y repiten el seguimiento de un caso vencido cada ocho horas laborales. Ambos valores y la activación son editables por prioridad. Si Seguimiento está activo, un caso vencido asignado a otra persona también notifica al responsable general. No se duplica el aviso cuando ambos son la misma persona. Estos recordatorios no se envían al solicitante.

La programación se revisa cada minuto y solo encola o envía recordatorios dentro del horario laboral. Se deduplican por caso, etapa, ciclo y período. Un aviso pendiente se omite si el caso se resuelve, se pausa, se reasigna, cambia su vencimiento o ya recibió la primera respuesta; un aviso vencido reciente reemplaza pendientes anteriores. Los avisos de creación y respuestas conservan su entrega habitual, aunque se registren fuera del horario laboral.

La migración `20261130233605_support_service_levels_and_routing.sql` incorpora estas reglas sin abrir acceso a otros roles. Las pruebas adicionales comprueban fines de semana, feriados, cómputo de horas, asignación, plazos conservados, pausa, reapertura, deduplicación y edición visual. No generan correos reales.

## Dashboard de soporte

**Soporte → Dashboard de soporte**, o la pestaña Dashboard, presenta ocho indicadores: casos recibidos, resueltos, pendientes, vencidos, promedio de primera respuesta, promedio de resolución, cumplimiento de primera respuesta y cumplimiento de resolución.

Los filtros seleccionan casos por fecha de creación, sociedad, área, categoría, responsable y prioridad. Los estados reflejan la situación al consultar. “Resueltos” significa casos del grupo seleccionado que actualmente están resueltos; no representa todos los casos que se cerraron dentro de esas fechas. Pendientes incluye nuevos, en proceso y esperando al solicitante. Los vencidos excluyen resueltos y casos en espera.

El cumplimiento de primera respuesta usa como denominador los casos con respuesta registrada; el de resolución, los casos resueltos. Sin observaciones se muestra —. Los promedios se calculan en horas laborales con el calendario de cada caso; el tiempo de resolución descuenta pausas y usa el último ciclo si se reabrió. El tiempo efectivo consumido se obtiene de su presupuesto de horas y la distancia laboral hasta su vencimiento, por lo que no se incluyen los períodos en espera.

Los gráficos muestran ingresos por fecha, distribución por estado, área, categoría, prioridad y antigüedad de pendientes en días calendario. La serie se agrupa por día, semana o mes según el período y muestra como máximo 24 meses, indicando siempre sus fechas. Las tablas permiten consultar la carga actual por responsable y abrir hasta ocho casos pendientes priorizados por vencimiento, prioridad alta y antigüedad.

Seleccionar un área, categoría o responsable en un gráfico o tabla aplica ese filtro al dashboard completo. Las cifras se agregan en la base de datos sobre todos los casos coincidentes, sin limitarse a la página de 50 filas de la bandeja. Los estados vacíos y errores no muestran porcentajes de cumplimiento ficticios ni cifras anteriores como si fueran actuales.

La migración `20261130235238_support_dashboard.sql` añade una consulta protegida por la misma sesión y rol Administrador del piloto. No modifica casos ni genera avisos. Las pruebas verifican agregaciones sobre más de 50 casos, denominadores, filtros, límites de fechas por zona horaria, permisos, gráficos, navegación a detalles, estados vacíos y presentación móvil.

La migración `20261201000901_fix_support_settings_save.sql` limita explícitamente el guardado de la configuración al registro único `id=true`. Es necesario porque las conexiones de PostgREST aplican la protección `safeupdate`, que rechaza actualizaciones sin condición. Se mantienen la revisión de concurrencia, el rol Administrador y las validaciones. La prueba de regresión utiliza los plazos 4/12, 8/24 y 12/32 horas y el día no laborable 2026-12-01.

## Días no laborables y motivos

En **Tiempos y avisos**, Administrador puede registrar una fecha y su **Motivo / Conmemoración**, editar el motivo en la lista agrupada por año o quitar la fecha. **Guardar configuración** persiste los cambios con control de revisión. El motivo es opcional y admite hasta 200 caracteres; cada fecha se registra una sola vez. Se conserva la lista de fechas usada por el cálculo laboral y los motivos se guardan como metadatos `calendar.holiday_reasons`.

La migración `20261201010959_support_holiday_reasons_cr_2027.sql` carga los 12 feriados nacionales de Costa Rica para 2027: 1 de enero; 25 y 26 de marzo; 11 de abril; 1 de mayo; 25 de julio; 2, 15 y 31 de agosto; 15 de septiembre; 1 y 25 de diciembre. Fuentes consultadas el 30 de noviembre de 2026: [MTSS, días feriados](https://www.mtss.go.cr/temas-laborales/) y [TEC, calendario de feriados 2027](https://www.tec.ac.cr/vacaciones-dias-asueto-2027). Se registran en sus fechas de celebración, sin asuetos municipales ni vacaciones propias del TEC.

La carga conserva las fechas, los motivos existentes, el responsable, los horarios y los plazos por prioridad. Si ya está registrado el 1 de diciembre de 2026 sin motivo, agrega **Día de la Abolición del Ejército**. Los casos existentes conservan su calendario y vencimientos; los nuevos casos usan los feriados configurados. Las pruebas verifican persistencia, edición, eliminación, compatibilidad con clientes anteriores, validación de motivos, Semana Santa, conservación de los calendarios de casos e interfaz en escritorio y móvil.
