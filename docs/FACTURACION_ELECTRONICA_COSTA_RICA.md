# Facturación electrónica de Costa Rica en Gentia

La integración está restringida a las sociedades activas cuyo país es Costa Rica. Consulta y emisión usan FacturaenCR v2 en SANDBOX. Los nombres y códigos se documentan en la [API de FacturaenCR](https://facturaencr.com/docs) y en las [estructuras de Hacienda v4.4](https://www.hacienda.go.cr/docs/ANEXOS_Y_ESTRUCTURAS_V4.4.pdf).

| Ficha | Datos fiscales |
| --- | --- |
| Sociedad emisora | Identificación, razón social, código de actividad, correo, ubicación y teléfono, sucursal y terminal. La identidad firmante proviene del certificado vinculado al proveedor. |
| Clientes y proveedores | Tipo y número de identificación, nombre fiscal, actividad, correo, ubicación nacional o señas del exterior y teléfono. La obligatoriedad depende del comprobante. |
| Productos y servicios | CABYS y unidad de medida. |
| Impuestos | Código de impuesto y código de tarifa de IVA ante Hacienda. Para una exoneración, la ficha del impuesto conserva el código fiscal de la tarifa original aunque el impuesto registrado en Gentia represente solo el IVA neto. |

| Origen finalizado en Gentia | Documentos y datos adicionales |
| --- | --- |
| Factura de venta | Factura 01, tiquete 04 o factura de exportación 09. Condición de venta, plazo si aplica, medio de pago, receptor, moneda y tipo de cambio a CRC, detalle CABYS e impuestos. |
| Nota de venta | Débito 02 o crédito 03. Líneas e impuestos, documento original y motivo de referencia. |
| Cobro | Recibo de pago 10. Receptor, condición 09 u 11, medio de pago, importes aplicados y documento de referencia. |
| Factura de proveedor | Compra 08 o mensaje receptor 05, 06 o 07. En compra, identidad del proveedor, detalle y referencia. En mensaje receptor, clave y fecha original, respuesta, total y desglose de IVA según corresponda. |

La subficha **Ficha fiscal CR** se abre desde los catálogos o el detalle de la entidad. Al abrir una transacción contabilizada, **Facturación electrónica** carga sus datos.

**Consultar en Hacienda** recupera el tipo de identificación y las actividades económicas activas de la identificación guardada. Permite revisar la actividad principal y elegir una secundaria. Conserve la actividad que corresponda a la operación. La consulta no modifica la ficha hasta que se guarde. [API pública de Hacienda](https://api.hacienda.go.cr/docs)

**Provincia**, **Cantón**, **Distrito** y las sugerencias de **Barrio o localidad** usan el catálogo territorial de Gentia derivado de los datos del IGN de 2026. Los códigos de cantón y distrito se guardan con dos dígitos y el barrio se guarda por nombre. Las opciones de barrio se limitan a localidades registradas en el distrito elegido y admiten texto manual. El padrón por cédula no informa el domicilio. [División territorial 2026](https://www.snitcr.go.cr/pdfs/ign_repositorio/DTA-TABLA%20POR%20PROVINCIA-CANT%C3%93N-DISTRITO%202026.pdf) [Localidades 2026](https://www.snitcr.go.cr/pdfs/repositorio_especializado/Centros%20Poblados%20y%20Localidades%20%282026%29.pdf)

El listado permite consultar el estado reportado por Hacienda y descargar el PDF, XML firmado y XML de respuesta cuando el proveedor los pone a disposición. Los datos se validan antes de emitir y se registra un identificador de idempotencia por intento. Un envío sin confirmación queda bloqueado para revisión con el proveedor antes de emitir nuevamente.

## Exoneraciones y estado en la transacción

En **Clientes → Ficha fiscal CR → Exoneraciones de IVA** registre el documento, la institución, la fecha de emisión, la vigencia, los puntos de IVA autorizados y la cobertura CABYS. Complete el artículo e inciso cuando correspondan. Gentia aplica las autorizaciones vigentes al IVA de las líneas cubiertas de facturas y tiquetes, y utiliza el comprobante original aceptado para conservar el tratamiento fiscal de las notas de ajuste. Los tipos de autorización reservados para notas se validan según el tipo de comprobante. Para los tipos 04 y 11 de autorización, la validación consulta EXONET; FacturaenCR documenta que la emisión SANDBOX puede devolver rechazo para esas autorizaciones aunque la consulta las encuentre vigentes.

Gentia verifica que el IVA neto y el total del comprobante electrónico coincidan con la transacción contabilizada. Para una venta de 100 con IVA original del 13 % y 5 puntos exonerados, el comprobante declara 13 de IVA, 5 exonerados y 8 de IVA neto. Gentia debe tener contabilizados esos 8 para emitir. Exportación 09, recibo de pago 10 y mensajes de receptor 05–07 usan sus estructuras, sin un bloque de exoneración del cliente.

**Estado de Hacienda** muestra el estado, el consecutivo y el mensaje en el detalle de ventas, notas, cobros y compras vinculados. **Actualizar estado** vuelve a consultar al proveedor. El estado y el mensaje más recientes permanecen disponibles al volver a abrir la transacción.

## Configuración por sociedad

En **Supabase Vault** cree los secretos `facturaencr_sandbox_<ID>_api_key` y `facturaencr_sandbox_<ID>_api_secret` de la sociedad. En Vault, cada campo **Secret** recibe únicamente el valor correspondiente. El alias de FacturaenCR puede anotarse en la descripción. Gentia lee el par desde el servidor, con una función de acceso exclusivo a `service_role`. Para GBS Data Corporation, el ID de Gentia es 29. [Supabase Vault](https://supabase.com/docs/guides/database/vault)

La configuración por variables del servidor conserva prioridad si el par completo está disponible. Para usar esa opción, defina `FACTURAENCR_SANDBOX_<ID>_API_KEY` y `FACTURAENCR_SANDBOX_<ID>_API_SECRET`. Gentia toma el par de una sola fuente. FacturaenCR exige ambos valores y los permisos `documents:read` y `documents:write`. [Autenticación de FacturaenCR](https://facturaencr.com/docs)

Como alternativa, el servidor puede montar una carpeta privada en `FACTURAENCR_SANDBOX_SECRET_DIR`. Debe ser una ruta absoluta fuera de `public` con permisos de lectura limitados a la cuenta del ERP. Cada archivo `<ID>.json` contiene los campos `apiKey` y `apiSecret`.

Configurar el emisor en **Fichas fiscales**, disponer de su certificado SANDBOX vigente en el portal de FacturaenCR y pulsar **Verificar conexión**. Gentia comprueba que el ambiente de la llave es SANDBOX y que el certificado corresponde a la cédula de la sociedad. No se debe reutilizar un emisor compartido para simular que una sociedad quedó conectada.

Aplicar `scripts/gentia-fe-cr.sql` a la base que atiende la instancia de pruebas. La operación requiere el secreto de servicio de Supabase, ya utilizado por otros procesos internos de Gentia, para registrar los resultados del proveedor. Las sesiones de navegador solo acceden a los registros correspondientes a su sociedad y permisos.
Aplicar después `scripts/gentia-fe-cr-exemptions-status.sql` para almacenar el estado de Hacienda en la transacción.
Aplicar `scripts/gentia-fe-cr-vault.sql` para habilitar la lectura del par desde Vault.
Aplicar `scripts/gentia-fe-cr-tax-equivalences.sql` para completar las fichas y los comprobantes a partir de las tarifas y tratamientos de IVA registrados en Gentia. Las equivalencias guardadas en la ficha tienen prioridad.
