# Banco Bolivariano Ecuador — archivo SAT de órdenes de pago

Implementación basada en el manual **ECUADOR BANCO BOLIVARIANO.pdf** recibido el 2 de diciembre de 2026. Se utiliza la **tabla 4, formato vigente**, de las páginas 14 a 16, y la codificación bancaria del anexo 2. El usuario confirmó que AMPINSTFIN está activo. La aceptación de un archivo en el portal SAT debe verificarse con el banco; el formato permanece identificado como pendiente de validación bancaria en Gentia.

## Uso en Tesorería

1. Abra **Tesorería > Generador de archivos de pago** y seleccione la cuenta pagadora Bolivariano de Ecuador en USD.
2. Pulse **Configurar datos SAT**. Registre el código de empresa de cinco dígitos asignado por el banco, un identificador comercial de ocho letras o números, la subempresa de seis dígitos si corresponde y el submotivo de pago.
3. Seleccione **R** o **C** para el RUC, según la configuración confirmada con el banco. Gentia no escoge uno de forma automática: la tabla de pagos enumera C/P, mientras la tabla de autorizados contempla R. Confirme también la habilitación de AMPINSTFIN.
4. Busque solicitudes CxP aprobadas y sin lote asignado de la subsidiaria y moneda seleccionadas. El vencimiento de las facturas se muestra como referencia y no limita la búsqueda. En cada fila elija la cuenta **Principal** o **Secundaria** del proveedor. Se muestran banco, tipo de cuenta y número. Una cuenta secundaria no sustituye automáticamente una principal incompleta.
5. Corrija las observaciones de identificación, banco, número, tipo de cuenta o moneda. Marque las solicitudes, revise total y datos SAT y genere el archivo.
6. Cargue el `.BIZ` en SAT y verifique su resultado. Generar, descargar o marcar enviado no ejecuta pagos en Gentia.
7. La importación automática de respuestas SAT queda pendiente de validar: el manual de retorno contiene posiciones superpuestas y no se recibió una muestra de respuesta. Se conserva el registro de referencia global para un lote que el banco haya confirmado **completamente**.

La configuración exige permiso de creación de lotes, la sesión y rol activos, y una cuenta de la subsidiaria autorizada. Los cambios de configuración llevan control de revisión. No se precargan códigos de empresa reales ni se modifica información de proveedores, facturas o pagos existentes al instalar el formato.

## Reglas de archivo

- Archivo de detalle sin cabecera ni pie; cada registro comienza con `BZDET` y tiene **468 bytes**, seguido de CRLF. Sin BOM. Texto en ASCII transliterado, compatible con ISO-8859-1.
- Nombre: identificador comercial de ocho caracteres + fecha de generación de Ecuador `AAAAMMDD` + secuencial del lote + `.BIZ`. El manual no fija el ancho del secuencial; Gentia utiliza un mínimo de cuatro dígitos y nunca lo trunca. La fecha de generación se distingue de la fecha programada de ejecución.
- `CUE` para el código SAT 34 (Bolivariano); `COB` para otros bancos. Cuenta interna de diez dígitos y cuenta interbancaria de hasta dieciocho, sin eliminar ceros iniciales.
- `03` para Corriente y `04` para Ahorros. Las cuentas especiales/contables 08 y 09 del manual no se habilitan porque el maestro de proveedores ofrece Ahorros y Corriente.
- Código de país 001, moneda 1 (USD), servicio RPA y monto positivo con trece enteros y dos decimales implícitos. Los importes con fracciones inferiores a un centavo se rechazan; no se redondean ni se ajustan retenciones para formar el archivo.
- Identificación C: cédula de diez dígitos con verificador; R: RUC de trece dígitos, exportado como R o C según la configuración; P: pasaporte alfanumérico de hasta catorce caracteres. Se amplían las opciones de identificación bancaria del proveedor sin retirar F/J/DIMEX/NITE.
- El número de comprobante de quince dígitos corresponde al identificador único de la línea del lote. El concepto procede de la solicitud y se limita a sesenta caracteres como indica el banco.
- Los códigos SAT no son los IDs internos de bancos de Gentia. Mapeo inicial: Bolivariano 34, Guayaquil 17, Austro 35, Pichincha 10, Internacional 32, Pacífico 30, Produbanco 36, ProCredit 87 y JEP 6. Un banco sin equivalencia se bloquea hasta configurar su código oficial.

## Integridad y compatibilidad

La cuenta destino, tipo, identificación, beneficiario, concepto, códigos SAT y configuración del banco se capturan al generar y forman parte del sello del lote. Editar posteriormente un proveedor o la configuración no cambia las instrucciones ya emitidas. El servidor vuelve a validar disponibilidad, reservas, saldos, moneda y dimensiones desde las solicitudes aprobadas; el cliente solo envía IDs y la elección principal/secundaria.

Se mantienen las capacidades de un solo uso para guardar archivos, el checksum SHA-256, las restricciones de estado, rol y subsidiaria y la separación entre generar un archivo y contabilizar pagos. Los formatos previos siguen el flujo existente; una prueba comprueba que un lote anterior conserva su OID de función, sello y bytes después de la migración.

## Validación

Ejecutar `npm run test:bolivariano-payments`. Las pruebas usan bases PGlite, servicios HTTP y cuentas ficticias; no conectan con SAT ni ejecutan pagos reales. Se verifican campos por posición, nombre, longitud, centavos, CUE/COB, cuentas secundarias, errores, configuración, concurrencia, permisos, integridad, descarga y presentación móvil, además de las regresiones de lotes existentes.
