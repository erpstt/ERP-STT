# Clasificación de cuentas por cobrar: errores públicos

El adaptador copiaba cualquier texto de error del proveedor en las rutas de consulta, marca, operación financiera y exportaciones. Ahora sólo conserva ocho mensajes literales de tres estados SQL verificados en las definiciones actuales:22023,40001 yP0001. Se exige coincidencia completa de código y cadena; datos añadidos, mensajes dinámicos, HTML, casts y restricciones reciben un texto fijo. Se mantienen HTTP400/409 y las respuestas401/403 filtradas por el servicio compartido.

No cambian permisos, filtros, paginación, marcas, datos de operación, monedas, saldos ni exportación Excel. Un cuerpo JSONnull completo mantiene su fallo anterior: el módulo lanza TypeError sin status y el router responde400 genérico con referencia de solicitud. No se publica la excepción interna.

La validación conserva un rojo real del módulo/router, veinte casos verdes de seguridad y éxito, dos regresiones de cuerpo nulo y tres casos existentes. Las21comprobaciones de aislamiento se informan aparte. El lote final se compila y ejecuta conjuntamente antes de publicarse; usa datos/proveedor de loopback sintéticos y límites de IO instalados antes de importar ERP. PDF negativo comprueba que el fallo ocurre antes de invocar el renderer; no certifica el worker Chromium.

La revisión de catálogo se limita a definiciones/metadatos, sin invocar funciones ni leer filas Auth/financieras. No se modifican migraciones, datos o permisos. M03 y la aceptación final con actores legítimos siguen parciales para otros canales.
