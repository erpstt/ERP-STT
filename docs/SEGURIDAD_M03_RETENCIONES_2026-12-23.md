# Retenciones: mensajes públicos del proveedor

El adaptador del reporte copiaba cualquier mensaje recibido de PostgREST con SQLSTATE 22023 a un error HTTP 400. El router publicaba ese texto en las opciones, la consulta y la exportación Excel. Esto podía revelar detalles internos del proveedor.

Ahora sólo se conservan dos validaciones literales del SQL actual: «Revise las fechas y el tipo de tercero.» y «El reporte supera 20.000 movimientos. Reduzca el período o los filtros.». La coincidencia exige una cadena idéntica completa; los demás mensajes 22023 reciben «Revise los filtros del informe de retenciones.». Los otros códigos mantienen el mensaje fijo HTTP 500. Se conservan permisos, 401/403, validaciones de entrada, resultados y formato Excel.

La evidencia roja reprodujo la fuga tanto en el módulo compilado como mediante el router HTTP real, con un proveedor sintético de loopback. Tras el cambio, 32 pruebas locales aprobaron: incluyen mensajes SQL/HTML, valores no textuales, prefijos con datos añadidos, errores de acceso, filtros, resultado JSON y un libro XLSX real. No se enviaron solicitudes al proveedor real ni se consultaron datos, documentos, Auth o correo. CI añade esta suite explícitamente, conservando las anteriores.

El alcance es un módulo. Otros adaptadores de reportes y la aceptación final con actores legítimos siguen pendientes; estas pruebas no certifican por sí solas la operación productiva completa.
