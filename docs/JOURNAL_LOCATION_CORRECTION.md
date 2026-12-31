# Corrección administrativa de ubicación

En el comprobante de un asiento contabilizado de cheque o transferencia de una
solicitud aplicada, el Administrador puede abrir **Corregir ubicación**. Selecciona
una partida de costo o gasto, una ubicación habilitada para la subsidiaria y un
motivo de 20 a 1000 caracteres. La confirmación explícita registra el cambio.

Esta operación modifica únicamente `journal_line.location_id`. El encabezado,
las otras partidas, los importes, las monedas, las tasas, los saldos bancarios,
el pago, la solicitud, el estado del período y las filas de `gl_impact` se
conservan. No se reabre el GL ni se contabiliza nuevamente el pago. Las
protecciones ordinarias siguen rechazando ediciones del pago aplicado.

El servidor comprueba el rol administrativo activo, la autorización de asientos,
la subsidiaria activa, la ubicación y una revisión de la partida. Un contexto
privado vinculado a la transacción y al proceso autoriza una única transición
de ubicación. No depende de banderas de sesión editables por el cliente.
La operación compara controles antes y después; si otra función altera datos
financieros, se revierte completa. También se revierte si falla la auditoría.

La historia privada es inmutable y guarda motivo, ubicación anterior y nueva,
partida, administrador solicitante, identidad real del ejecutor y controles.
El evento central es `JOURNAL_LINE_LOCATION_CORRECTION`. Los clientes no tienen
acceso directo al contexto ni al motor privado. El mantenimiento por el dueño
de la base de datos conserva su identidad `SYSTEM_JOB` y registra separadamente
al administrador que solicitó la corrección; no suplanta su sesión.

Alcance: partidas de costo o gasto en pagos por cheque/transferencia de solicitudes
aplicadas y partidas de la cuenta 632001 en transferencias bancarias aprobadas.
En estas últimas se comprueba también la identidad de la transacción y de las dos
cuentas bancarias dentro de la misma subsidiaria; el encabezado de transferencia
y ambas cuentas se incluyen en los controles financieros. Las claves foráneas del
historial permanecen vigentes. No habilita modificaciones de importes, fechas,
cuentas, departamentos ni otros tipos de documentos protegidos.

## Ubicación en nuevas transferencias

El formulario incluye una ubicación obligatoria, limitada a las vinculadas a la
subsidiaria activa mediante `location_subsidiaries`. Con una sola ubicación se
selecciona automáticamente. Con varias se exige una selección explícita; sin
ubicaciones habilitadas no se contabiliza la transferencia. El servidor repite
la validación y conserva la ubicación en el encabezado y todas las partidas,
incluidas comisiones y diferencias cambiarias. Edición y reversión la conservan.
Las fórmulas, importes, tasas y movimientos bancarios no cambian.

La corrección histórica se solicita por partida y queda auditada sin modificar
el encabezado ni regenerar el GL. Los cobros y aperturas que ya tenían ubicación
no necesitan corrección.

## Revaluaciones y reversiones automáticas

El mantenimiento de ubicaciones faltantes en las cuentas 422002 y 632002 utiliza
un motor privado adicional, sin acceso para clientes, usuarios autenticados ni
`service_role`. Comprueba el administrador solicitante, la subsidiaria, la
ubicación habilitada y la revisión exacta de la partida. El asiento debe estar
vinculado al proceso real de revaluación y ser su asiento original, reversión o
anulación; sus cuentas deben coincidir con las del proceso. Solo completa una
ubicación nula. No permite cambiar cuentas de balance ni una ubicación existente.

El motor conserva la identidad real del ejecutor, registra el solicitante y usa
el historial inmutable existente. Compara también el proceso de revaluación
completo antes y después. La protección original de revaluaciones reconoce
únicamente la transición de ubicación autorizada por el contexto privado; las
ediciones ordinarias siguen protegidas y no se activa una sesión de
contabilización para efectuar la corrección. No se actualizan el encabezado,
el snapshot de revaluación, los importes, las tasas, los períodos ni el Mayor.

Validación: motor SQL con identidad, auditoría y protecciones reales sobre datos
sintéticos; API y rutas HTTP aisladas; navegador con revisión, confirmación,
concurrencia de clics y cambio de empresa; regresiones del visor, PDF y rutas.
El operador antiguo `journal-type-ui.test.mjs` depende de un módulo local ausente
en `.tmp/record-audit-validation` y no forma parte de estos controles aislados.
