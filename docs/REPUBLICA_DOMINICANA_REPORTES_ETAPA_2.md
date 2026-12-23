# Reportes mensuales de República Dominicana

Entrada: Informes > Fiscal > República Dominicana · 606 / 607, o `/dominican-fiscal-reports.html`.

El usuario confirmó que las tres subsidiarias dominicanas actuales son emisores 100 % electrónicos. La migración registra ese régimen exclusivamente para las tres existentes. El 606 permite descargar TXT para remisión cuando no hay pendientes. El 607 conserva consulta y Excel de control interno; el TXT queda bloqueado tanto en pantalla como en la API. No se remiten declaraciones a DGII desde esta implementación.

## Datos y conciliación

La consulta incluye facturas y notas de Compras/Ventas, con sus aplicaciones de pagos/cobros. Compara los importes fiscales capturados en DOP con el total contable original convertido a su tasa de emisión. Las compañías actuales tienen moneda funcional DOP. Una tasa inválida, falta de captura, cambios de fecha, duplicados, retenciones sin conciliar o NCF incompatibles bloquean el TXT. Los documentos revertidos o sin contabilizar se identifican fuera del detalle. Los gastos bancarios y asientos manuales no registrados en estos módulos requieren conciliación adicional antes de presentar.

Se seleccionan documentos por emisión y facturas de meses anteriores cuyo pago se completa en el mes con retención. Los pagos parciales no generan segundas remisiones; se acumulan las retenciones al completar el pago. La liquidación se determina con los saldos y aplicaciones originales a seis decimales, sin usar los centavos redondeados de presentación. Se mantiene la fecha original de la factura. Los importes de las notas de crédito son positivos en el TXT y negativos en los controles contables. Las notas requieren captura de la factura original y referencia coincidente.

El motor conserva soporte para el 607 tradicional/mixto, sin activar ese régimen en las tres compañías. Sus e-CF se excluyen del TXT. Las B02 inferiores a RD$250,000 de base van al resumen OFV; las que alcanzan el umbral van también al detalle. Las notas que modifican B02 no se excluyen por ese umbral. La captura admite identidad vacía exclusivamente en operaciones de consumo que cumplen la excepción. En E32 se compara el total con impuestos con RD$250,000; las notas verifican el importe de la factura original antes de permitir una identificación ausente. Los E32 siguen formando parte del control interno y no del TXT 607.

Para períodos históricos debe comprobarse que el régimen confirmado de la subsidiaria corresponde al que aplicaba en ese período. El control interno no verifica en línea el estado de aceptación de un e-CF en DGII.

## Archivos e historial

El TXT usa encabezado de cuatro campos y detalle de 23 campos delimitados por pipe, fechas AAAAMMDD y líneas CRLF. Se verificó el orden mediante lectura pasiva de las plantillas XLS suministradas, sin ejecutar macros. El nombre es `DGII_F_606_RNC_AAAAMM.TXT`. No se produce un TXT vacío como sustituto de la declaración informativa.

El Excel incluye Resumen, Detalle, Pendientes, Consumo OFV y Control de alcance. Puede descargarse con errores para facilitar correcciones. La descarga conserva una versión de los datos fuente en tablas privadas, con usuario y fecha. Una versión anterior se consulta y descarga sin mezclarla con cambios posteriores. Descargas repetidas de los mismos datos reutilizan versión. Máximo 250 versiones por compañía/formato/período y 20 000 documentos por consulta, sin truncamiento silencioso.

Las versiones guardadas no acreditan remisión, prevalidador aprobado ni aceptación por DGII. El usuario debe completar la captura, revisar las diferencias, utilizar el prevalidador oficial y remitir por la Oficina Virtual según corresponda.

## Permisos y pruebas

Se requieren acceso general a informes y `reports:dominican-fiscal:view`. La opción aparece en la matriz de roles; no se copian permisos de otros informes. El administrador conserva su acceso general. La base verifica subsidiaria activa, país DO y pertenencia del historial; las tablas, vistas y auxiliares internos no permiten acceso directo a usuarios.

Pruebas específicas: `dominican-report-model.test.mjs`, `dominican-report-sql.test.mjs`, `dominican-report-api.test.mjs` y `dominican-report-ui.test.mjs`. Cubren contrato TXT, conciliación, pagos parciales, retenciones posteriores, notas, consumo, bloqueo electrónico 607, versiones, permisos, errores públicos y presentación en móvil/escritorio. Se conserva la regresión de la primera etapa.

## Referencias

- [Norma 07-2018 y anexos](https://dgii.gov.do/legislacion/normasGenerales/Documents/NG%20sobre%20Comprobantes%20Fiscales/Norma07-18.pdf).
- [Instructivo 606, febrero 2026](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/formatoEnvioDatos/Documents/4-LlenadoyEnvioFormato606.pdf).
- [Instructivo 607, diciembre 2025](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/formatoEnvioDatos/Documents/5-InstructivoLlenadoyenvioFomato607.pdf).
- [DGII: facturas a crédito y retenciones posteriores](https://ayuda.dgii.gov.do/conversations/formatos-de-envo-de-datos/ca3506-cmo-debo-reportar-las-facturas-a-crdito-en-los-formatos-606-y-607/5f3c17698cd858ce879c4214?commentId=5f3c18158cd858ce87b60f50).
- [DGII: pagos parciales](https://ayuda.dgii.gov.do/conversations/discusiones/retencin-de-itbis-por-servicios-de-persona-fsica-en-pagos-o-abonos-parciales-a-facturas/6aa173cc36bf1aa7f10cdc37?commentId=6aa184f311dbe6fb9c5169f4).
- [DGII: emisores 100 % electrónicos y formatos](https://ayuda.dgii.gov.do/conversations/discusiones/los-formatos-de-envo-de-datos-606-607-608-y-609-dejarn-de-usarse-con-la-facturacin-electrnica/6580aceaf34cb207e48b8c92?commentId=6581925df34cb207e48b9655).
- [DGII: identificación en consumo electrónico](https://dgii.gov.do/legislacion/consultas/Consultas%20Tecnicas%202025/Agosto/Consulta%2017-Facturaci%C3%B3n%20electr%C3%B3nica.pdf).
