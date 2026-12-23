# Captura fiscal de República Dominicana

Implementación local de la primera etapa. No incluye exportadores 606/607 ni remisión a DGII.

## Uso

Desde la consulta o edición de una factura o nota guardada aparece «Información fiscal de República Dominicana» cuando el servidor confirma que el país ISO de la subsidiaria activa es DO. En pagos y cobros se selecciona una de las facturas aplicadas; cada aplicación conserva su propia captura. Los documentos nuevos se capturan fiscalmente después de guardarlos, desde su consulta o edición.

El formulario conserva identificación y tipo, NCF/e-NCF, comprobante modificado, fecha, clasificación fiscal, separación de bienes y servicios, ITBIS facturado, proporcional y al costo, impuestos adicionales, propina y formas de pago/venta. Para el 606 el ITBIS por adelantar se obtiene como facturado menos llevado al costo. Las notas requieren NCF modificado. Los pagos y cobros conservan monto aplicado, fecha de pago o retención, ITBIS/ISR retenidos y tipo de ISR en compras.

Los importes se ingresan en DOP y se almacenan como centavos enteros. Esta pantalla exige que quien captura convierta previamente los documentos en moneda extranjera usando el tipo de cambio contable correspondiente. No recalcula asientos ni presume que la moneda original sea DOP. Los campos de percepciones no habilitados en los instructivos suministrados no se activan en esta etapa.

## Persistencia y controles

- RPC `dominican_fiscal_capture`, ejecutada con identidad del usuario y contexto de dispositivo del servidor.
- País y permisos obtenidos en base de datos desde la subsidiaria activa. El cliente no puede elegir subsidiaria.
- Verificación de pertenencia de cada documento y de la factura aplicada al pago/cobro.
- Tablas privadas con RLS, sin permisos directos para usuarios, rol anónimo ni service_role.
- Captura suplementaria: no modifica importes ni estados contables. Los datos históricos se completan explícitamente, sin backfill.
- Versionado optimista, bloqueo transaccional por documento y auditoría de cada versión, incluyendo factura aplicada.
- El formulario permite completar datos después de contabilizar. No obliga a capturarlos para contabilizar; la futura etapa de exportación deberá rechazar documentos incompletos y conciliar los valores fiscales con la contabilidad.

## Validación y entrega

Pruebas: `scripts/dominican-fiscal.test.mjs`, `scripts/dominican-fiscal-sql.test.mjs` y `scripts/dominican-fiscal-ui.test.mjs`. SQL ejecutado exclusivamente en PGlite con datos sintéticos; UI en Chromium local con API simulada. No equivalen a validación funcional en producción.

Migracion: `20261223180000_dominican_fiscal_capture.sql`. La copia aislada sobre main compila correctamente con las dependencias fijadas. Las pruebas especificas pasan. La aplicacion y publicacion se verifican en el recibo local de despliegue; no reaplicar si figura registrada en Supabase.

La segunda etapa requiere reconciliación con un mes real, tratamiento fiscal del régimen/e-CF de la compañía, selección temporal de comprobantes/retenciones, consumidores finales y exportación al esquema vigente DGII.
