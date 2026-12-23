# Auditoría de actores: retiro del operador histórico conectado

La entrada actor-audit-tests.mjs elegía conexión PostgreSQL real por defecto, cargaba .env antes de validar modos y podía aplicar la migración histórica del motor de auditoría con --apply. Su variante local dependía de un paquete temporal fuera del árbol vigente. No se ejecutó esa entrada original ni se aplicó su SQL.

Ahora la entrada sólo devuelve el manifiesto de un archivo SQL fijo del repositorio: nombre, bytes y SHA256. --apply siempre se rechaza, incluso combinado con ayuda u otras opciones; --local, --test, destinos, credenciales y archivos alternativos también se rechazan antes de leer entorno o cargar PG. La ayuda no inspecciona la migración. Para modificar una BD se conserva el flujo de migraciones revisadas con historial.

El guard de los instaladores históricos incorpora esta cuarta entrada. Comprueba 96 ejecuciones CLI desde otro directorio y con credenciales sintéticas, bloqueando carga de entorno, PG, red y procesos externos. Las pruebas reales del motor, permisos y redacción siguen en audit-secret-redaction-db.test.mjs y las suites de auditoría existentes, con PostgreSQL en memoria. Esta sustitución no cambia SQL ni funciones de producción ni certifica todo el inventario residual.
