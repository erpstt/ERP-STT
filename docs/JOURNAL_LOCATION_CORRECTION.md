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

Alcance inicial: partidas de costo o gasto en pagos por cheque/transferencia de
solicitudes aplicadas. No habilita modificaciones de importes, fechas, cuentas,
departamentos ni otros tipos de documentos protegidos.

Validación: motor SQL con identidad, auditoría y protecciones reales sobre datos
sintéticos; API y rutas HTTP aisladas; navegador con revisión, confirmación,
concurrencia de clics y cambio de empresa; regresiones del visor, PDF y rutas.
El operador antiguo `journal-type-ui.test.mjs` depende de un módulo local ausente
en `.tmp/record-audit-validation` y no forma parte de estos controles aislados.
