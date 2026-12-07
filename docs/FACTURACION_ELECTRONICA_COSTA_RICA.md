# Facturación electrónica de Costa Rica en Gentia

La integración está restringida a las sociedades activas cuyo país es Costa Rica. Consulta y emisión usan FacturaenCR v2 en SANDBOX. Los nombres y códigos se documentan en la [API de FacturaenCR](https://facturaencr.com/docs) y en las [estructuras de Hacienda v4.4](https://www.hacienda.go.cr/docs/ANEXOS_Y_ESTRUCTURAS_V4.4.pdf).

| Ficha | Datos fiscales |
| --- | --- |
| Sociedad emisora | Identificación, razón social, código de actividad, correo, ubicación y teléfono, sucursal y terminal. La identidad firmante proviene del certificado vinculado al proveedor. |
| Clientes y proveedores | Tipo y número de identificación, nombre fiscal, actividad, correo, ubicación nacional o señas del exterior y teléfono. La obligatoriedad depende del comprobante. |
| Productos y servicios | CABYS y unidad de medida. |
| Impuestos | Código de impuesto y tarifa IVA. Las exoneraciones y datos especiales se completan en los campos adicionales del comprobante. |

| Origen finalizado en Gentia | Documentos y datos adicionales |
| --- | --- |
| Factura de venta | Factura 01, tiquete 04 o factura de exportación 09. Condición de venta, plazo si aplica, medio de pago, receptor, moneda y tipo de cambio a CRC, detalle CABYS e impuestos. |
| Nota de venta | Débito 02 o crédito 03. Líneas e impuestos, documento original y motivo de referencia. |
| Cobro | Recibo de pago 10. Receptor, condición 09 u 11, medio de pago, importes aplicados y documento de referencia. |
| Factura de proveedor | Compra 08 o mensaje receptor 05, 06 o 07. En compra, identidad del proveedor, detalle y referencia. En mensaje receptor, clave y fecha original, respuesta, total y desglose de IVA según corresponda. |

La subficha **Ficha fiscal CR** se abre desde los catálogos o el detalle de la entidad. Al abrir una transacción contabilizada, **Facturación electrónica** carga sus datos.

El listado permite consultar el estado reportado por Hacienda y descargar el PDF, XML firmado y XML de respuesta cuando el proveedor los pone a disposición. Los datos se validan antes de emitir y se registra un identificador de idempotencia por intento. Un envío sin confirmación queda bloqueado para revisión con el proveedor antes de emitir nuevamente.

## Configuración por sociedad

En el almacén privado de variables del servidor, crear el par `FACTURAENCR_SANDBOX_<ID>_API_KEY` y `FACTURAENCR_SANDBOX_<ID>_API_SECRET` para la sociedad asociada al certificado. El proveedor exige los dos valores y los permisos `documents:read` y `documents:write`. Por ejemplo, para una sociedad con ID 12, use el prefijo `FACTURAENCR_SANDBOX_12_`. La base de datos, los archivos públicos y Git no reciben el par de credenciales.

Como alternativa, el servidor puede montar una carpeta privada en `FACTURAENCR_SANDBOX_SECRET_DIR`. Debe ser una ruta absoluta fuera de `public` con permisos de lectura limitados a la cuenta del ERP. Cada archivo `<ID>.json` contiene los campos `apiKey` y `apiSecret`.

Configurar el emisor en **Fichas fiscales**, disponer de su certificado SANDBOX vigente en el portal de FacturaenCR y pulsar **Verificar conexión**. Gentia comprueba que el ambiente de la llave es SANDBOX y que el certificado corresponde a la cédula de la sociedad. No se debe reutilizar un emisor compartido para simular que una sociedad quedó conectada.

Aplicar `scripts/gentia-fe-cr.sql` a la base que atiende la instancia de pruebas. La operación requiere el secreto de servicio de Supabase, ya utilizado por otros procesos internos de Gentia, para registrar los resultados del proveedor. Las sesiones de navegador solo acceden a los registros correspondientes a su sociedad y permisos.
