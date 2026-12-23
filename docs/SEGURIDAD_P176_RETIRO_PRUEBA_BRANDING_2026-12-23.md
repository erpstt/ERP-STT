# Retiro de la prueba histórica de branding

`scripts/test-gentia-brand-db.mjs` deja de ser ejecutable como prueba conectada. La entrada histórica podía cargar entorno, usar PostgreSQL con un destino productivo por defecto y TLS sin verificación, y reproducir una migración antigua con reemplazos de funciones. Un rollback posterior no convierte ese arranque en una prueba aislada.

Ahora cualquier invocación, incluidas `--verify-only`, `--help` y `--apply`, termina con código 2 y un JSON fijo en stderr: `OPERATOR_RETIRED`, modo `blocked` y capacidades de entorno, conexión y SQL desactivadas. La entrada no importa módulos ni consulta argumentos, credenciales, red o archivos.

La guarda existente protege por separado el instalador ya retirado y esta prueba. Conserva sus once invocaciones anteriores y añade siete, con canarios, preloader de I/O bloqueada, el separador nativo de Node antes de la entrada y CWD temporal vacío. Son dos casos Node y 36 invocaciones CLI, contadas aparte. El archivo de guarda ya pertenece a la lista explícita del CI; no se agrega la entrada retirada a las pruebas automáticas.

No cambian la migración histórica, las funciones actuales de branding, sus pruebas puras, el producto ni la configuración. Este retiro no certifica el contenido de marca almacenado, el comportamiento actual de la base de datos, consumidores externos o la aceptación funcional. A08/M07 y el paso final por rol/empresa mantienen sus pendientes.
