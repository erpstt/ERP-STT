# Vista previa del antiguo validador de migraciones

`scripts/validate-migration-rollback.mjs` devuelve únicamente el nombre, tamaño y SHA256 de un archivo SQL situado directamente en `supabase/migrations`. Admite un nombre de archivo o su ruta directa, `--dry-run` y `--help`. No carga `.env`, abre conexiones ni ejecuta SQL.

Este comando **ya no valida la ejecución o sintaxis SQL ni garantiza rollback**. El operador anterior ejecutaba el archivo elegido contra PostgreSQL del entorno y anunciaba que sus cambios serían revertidos. Los límites transaccionales del archivo podían impedir que el rollback final cubriera todo. Esto se determinó leyendo el código; no se ejecutó SQL para comprobarlo.

La aplicación y validación funcional requieren un flujo de migraciones revisado y un entorno aislado adecuado. El manifiesto de esta entrada no acredita permisos, compatibilidad del motor, datos almacenados o efectos de una migración.

Se rechazan aplicación, destinos, credenciales, carga de entorno, rutas ajenas, traversal y enlaces. Las pruebas usan un CWD sintético con canarios, un límite nativo de argumentos y barreras de I/O; sólo leen archivos versionados para comparar el manifiesto. La biblioteca compartida permanece sin cambios. No se alteran producto, SQL histórico ni base alojada.
