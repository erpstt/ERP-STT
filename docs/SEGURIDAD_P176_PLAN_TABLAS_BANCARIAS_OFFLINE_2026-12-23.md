# P176: plan offline de inspección de tablas bancarias

`scripts/check-bank-form-tables.mjs` produce un plan JSON sin ejecutar SQL ni
abrir una conexión. Sustituye un inspector que cargaba `.env`, usaba un destino
fijo y desactivaba la validación TLS para consultar `information_schema`.
El original no tenía DML ni rollback y no se ejecutó durante este ajuste.

La lista de diecinueve tablas conserva nombres y orden; la consulta SELECT y sus
parámetros conservan el contrato de inspección. Se eliminan el destino y las
credenciales. El plan declara `NOT_EXECUTED` y `NOT_CHECKED`: no contiene resultados
`exists` simulados ni acredita existencia, columnas, permisos o esquema instalado.
No es una prueba funcional del motor bancario.

```powershell
node scripts/check-bank-form-tables.mjs
node --test --test-reporter=tap scripts/bank-form-tables-entrypoint-safety.test.mjs
```

La entrada sólo acepta su ejecución sin argumentos. Rechaza `--apply`, destinos,
credenciales y cualquier argumento antes de importar el módulo del plan o realizar
I/O del entorno. Ejecutar un inspector real requiere un proceso operativo aparte,
con alcance y acceso controlados; este comando no aplica ni consulta el plan.

Seis casos de guardas y contrato pasaron, con 28 invocaciones directas a Node
separadas. Verifican rechazos tempranos, JSON offline, copias independientes del
plan, canarios de entorno y denegaciones persistentes de PG, red, correo,
procesos, workers y navegador. No hay casos SQL/PGlite ni NodeTest implícitos de
la entrada CLI. El CI añade únicamente la guarda, que comprueba esa entrada.

Producto, SQL, bibliotecas y dependencias permanecen intactos. Publicación y
verificación se registran por separado en `CODEX.MD` local.
