# P176: integridad de consecutivos de factura en aislamiento

`scripts/sales-invoice-number-sequence-integrity-db.test.mjs` ejecuta PostgreSQL
WebAssembly en memoria, sin cargar variables de conexión, abrir PG ni consultar
una factura real. El operador anterior cargaba el entorno, desactivaba la
validación TLS, consultaba un identificador fijo, imprimía números y repetía la
migración histórica de octubre. No se ejecutó ese operador ni su reparación.

## Composición y alcance

La fixture reutiliza el writer vigente de facturas del aislamiento de PDF, con
identidad, sesión, dispositivo, permisos y compañía reales en datos sintéticos.
Instala el catálogo seguro de consecutivos y el límite vigente de autorización.
Conserva los generadores y los hashes originales del envoltorio de seguridad:
materializa sólo dos de sus siete runtimes, `next_transaction_number` y el
inicializador de series de factura. Los otros cinco no se instalan ni simulan.
Los cuerpos del writer permanecen iguales antes y después de la composición.

La tabla sintética de series se completa con los campos necesarios para estos
casos. Esto no certifica todo el DDL productivo, sus tipos o defaults. Tampoco
se reaplica la migración de octubre encima del writer protegido. La idempotencia
probada corresponde al inicializador vigente con historia sintética; no implica
idempotencia del replay completo ni reparación de documentos históricos.

## Evidencia funcional

Los catorce casos únicos comprueban inicialización y recuperación de una serie,
máximos importados sintéticos, formatos por compañía, AUTO con espacios y
mayúsculas, numeración comercial manual y edición sin consumo. Verifican la
correspondencia factura/transacción/diario en los casos automáticos; en manual,
el número comercial puede diferir y transacción/diario comparten el asignado.

También comprueban contadores BigInt como texto por encima de la precisión de
JavaScript, revisiones obsoletas, monotonía y formato usado, ACL y DML directo,
permisos de ventas separados del mantenimiento, sesión/rol/dispositivo/compañía,
rollback tras una reserva efectivamente alcanzada y rechazo del fallback temporal
cuando se agota bigint. Los rechazos conservan el estado observado de documentos,
series y contextos. No hay prueba de concurrencia física.

La rama probada es no CR y no República Dominicana. Las cuatro migraciones
dominicanas del 23 de diciembre se inspeccionan para fallar si comienzan a cambiar
este writer; no se presenta esto como aceptación fiscal CR/DR.

## Ejecución y guardas

```powershell
node --test --test-reporter=tap --test-concurrency=1 scripts/sales-invoice-number-sequence-integrity-db.test.mjs scripts/sales-invoice-number-integrity-entrypoint-safety.test.mjs
```

Las seis guardas rechazan argumentos antes de importar la fixture, usan un
directorio ajeno con entorno sintético y comprueban el bloqueo persistente de
PG, red, correo, procesos, workers y navegador. Las 28 invocaciones explícitas a
Node se contabilizan aparte; las dos repeticiones de los catorce casos no suman
casos únicos. El CI añade ambas entradas y conserva las anteriores y sus gates.

Son veinte casos únicos en total. No se cambian SQL, producto, dependencias ni
fixtures compartidas, y no se realizan operaciones de negocio o Auth reales.
La publicación y su verificación se registran por separado en `CODEX.MD` local.
