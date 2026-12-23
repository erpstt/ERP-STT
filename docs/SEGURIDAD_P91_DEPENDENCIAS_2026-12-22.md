# P91 y dependencias de seguridad — 22 de diciembre de 2026

Estado: publicado; migración aplicada y verificada mediante metadatos. El CI del commit que alinea el nombre de migración queda en seguimiento.

P91 protege los cuatro maestros globales `account_group`, `banks`, `payment_methods` y `payment_terms` con 16 políticas por acción, permisos de columna y guardas API/UI. Requiere contexto Auth/sesión/dispositivo, rol asignado y empresa activa asignada. Las modificaciones de grupos también exigen los permisos correspondientes a los efectos contables existentes. No asigna roles ni modifica datos de negocio, restricciones, triggers o permisos del servicio.

Se conserva la paginación actual y se comprueba la representación de las mutaciones para evitar confirmar una eliminación que no afectó ningún registro. El despliegue de API/UI compatible precede a la aplicación SQL. La migración completa se aplica una sola vez mediante el canal oficial y su archivo se alinea con la versión registrada por el servidor.

Las dependencias se validan en dos lockfiles independientes:

| Proyecto | Auditoría inicial | Candidato |
|---|---|---|
| ERP | 7 altas y 1 moderada | 0 avisos |
| Worker PDF | 1 alta y 1 moderada | 0 avisos |

`sanitize-html` se actualiza a 2.18.2 y `domutils` a 4.1.0 mediante un override limitado a `htmlparser2`. El ERP también actualiza los tipos y fija `unzipper` 0.12.5 para ExcelJS. Se validaron la interoperabilidad CJS/ESM y las rutas HTML/correo/XLSX utilizadas por el ERP.

ERP y worker declaran Node `>=24.18.1 <25`. Las dos etapas Docker del worker usan la imagen oficial `node:24.18.1-bookworm-slim` fijada al digest `sha256:235600a8101ab264e117b1768e925532262668dc9b581ef1dd7d96ced463b8e7`, verificado contra los bytes del manifiesto del registro. Se mantienen el usuario sin privilegios, el sandbox y el healthcheck. CI audita ambos lockfiles por separado y conserva la lista previa de pruebas, agregando las cuatro suites P91.

Las pruebas sintéticas de reportes se adaptan al catálogo, los permisos por reporte y los contratos HTTP/DOM vigentes desde noviembre. Los catálogos del fixture contienen únicamente claves explícitas; los permisos incompletos deben producir 403 antes de consultar al proveedor. Se preservan las aserciones de seguridad, tolerancias y hashes SQL, normalizando únicamente los finales de línea del fixture. La lista completa conserva 288 archivos explícitos, con 60 minutos para las pruebas y 90 para el trabajo CI completo (instalación, compilación, Chromium y auditorías incluidos), tras agotarse 40 minutos en la ejecución local previa.

Se corrigen dos defectos comprobados durante la validación: las acciones de cabecera con atributo `hidden` vuelven a ocultarse ante la regla CSS compartida; la exportación de estados conserva nombres/códigos literales como `=1+1` y elimina decoración solo en etiquetas de subtotales. Se mantienen la protección contra fórmulas CSV/XLSX y los cálculos monetarios. Las referencias públicas de CSS y JS cambian para renovar la caché.

Validado para el commit `a9502df9be55dd6606fdb098ae1a76275ea4c255`: batería local completa 2430/2430 en 288 archivos explícitos, sin fallos, cancelaciones ni pruebas omitidas; compilación Vue y TypeScript correcta; auditorías ERP y worker con 0 avisos y análisis de fuente limpio con canario verificado. La verificación productiva utilizó únicamente metadatos de esquema/ACL, historial, estado de despliegue, salud y recursos públicos; no utilizó usuarios, documentos, correo o filas financieras reales. El CI del commit posterior que alinea el historial queda en seguimiento; estos resultados completos corresponden al commit publicado indicado.

La API streaming `ExcelJS.WorkbookReader` conserva una carrera preexistente reproducida con ambas versiones de unzipper. No se encontraron consumidores de esa API en el ERP. Las rutas normales de libros XLSX sí se validan; esta actualización no certifica el streaming. Véanse el [issue 3064](https://github.com/exceljs/exceljs/issues/3064) y la [propuesta 3127](https://github.com/exceljs/exceljs/pull/3127).

La disponibilidad y estabilidad del worker en el sandbox privado de Railway corresponden al pendiente C02. La validación local del PDF no acredita el cierre de ese punto. P154, Turnstile y los demás pendientes del plan permanecen fuera de este cambio.

Migración registrada: `20261223032536_secure_global_financial_master_access.sql`. SQL idéntico al candidato revisado (9.073 bytes, SHA256 `5036cfe4ccafafc2321b71923611124aee0a63f73ef1000957236831ffb8c124`). Esta alineación cambia únicamente el nombre del archivo, su referencia de fixture y este registro.
