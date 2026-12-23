# Costos pendientes: mensajes públicos por estado SQL

El adaptador del reporte y sus reversiónes enviaba el mensaje completo de PostgREST al navegador para errores de validación, fechas, estado y restricciones. Las conversiones inválidas podían incluir valores recibidos; las restricciones podían revelar detalles internos.

Ahora se conservan sólo seis validaciones literales con SQLSTATE 22023 y ocho estados literales con SQLSTATE 55000 del motor SQL vigente. Se exige igualdad de la cadena completa y del código; los demás mensajes HTTP400 reciben «Revise monto, fecha y saldo.» y los HTTP409 reciben «El costo pendiente cambió o no puede reversarse. Consulte nuevamente el informe.». Se conservan 401/403/500, permisos, cuerpos RPC, resultados, saldos, reversión parcial/final, dimensiones, apertura y reintentos. No hay cambios SQL ni escrituras adicionales.

La evidencia roja reprodujo la fuga en el módulo compilado, router HTTP real con proveedor de loopback y una conversión PostgreSQL real en memoria. La corrección pasó 53 pruebas: veinte nuevas y treinta y tres existentes. Las pruebas ejercitan las tres migraciones actuales del motor, incluso saldos, concurrencia, idempotencia, dimensiones y origen negativo de apertura. No usan proveedor, Auth, filas de negocio ni correo reales. CI incorpora explícitamente las dos suites nuevas.

M03 sigue parcial: otros adaptadores de reportes necesitan revisión, y estas pruebas sintéticas no sustituyen la aceptación final con actores legítimos.
