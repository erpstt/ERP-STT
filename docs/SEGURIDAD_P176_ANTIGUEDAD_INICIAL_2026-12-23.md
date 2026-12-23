# Antigüedad de saldos iniciales: prueba aislada

La entrada histórica cargaba entorno y PostgreSQL antes de ejecutar sus casos. Ahora usa motores SQL reales de consulta en PGlite, barreras de IO y un modelo persistido sintético. No ejecuta el importador ni el posteo histórico.

Conserva55documentos CxC y4CxP con fechas documentales, tasas históricas y conciliación al GL; el día previo al asiento de apertura no contiene esos documentos. También conserva facturas ordinarias y añade paginación, importes originales, libro y centro de costo por línea, discrepancias visibles y exclusión de otras empresas. Instala los controles actuales de identidad, sesión, dispositivo, rol activo, empresa y permiso específico del reporte.

La cohorte suma42casos distintos:13funcionales/de permisos,6rechazos de argumentos y23regresiones existentes (19CxP y4cuentas de control CxC). Tres archivos propios y33dependencias existentes sin cambios; no se añade SQL productivo ni configuración. La cobertura corresponde al modelo de lectura sintético; no certifica importación, posteo, concurrencia física de PostgreSQL o aceptación productiva.
