# P176: plan offline de metadatos de saldos de apertura

`scripts/opening-balance-tests.mjs` produce un plan JSON sin consultar una base.
El original cargaba el entorno y abría PG con validación TLS desactivada para
tres SELECT de `pg_proc`, `pg_trigger` e `information_schema.columns`. No tenía
DML, rollback ni una prueba del proceso de contabilización. Tras las consultas
imprimía una señal de instalación correcta.

El plan conserva las consultas y expectativas históricas de seis funciones,
al menos seis triggers y siete columnas, sin afirmar que se hayan observado.
Declara `NOT_EXECUTED` y `NOT_CHECKED`; no presenta una instalación como aprobada.
Es distinto de las pruebas aisladas de bloqueos de fechas, y no certifica el
proceso completo de apertura, posting, GL, Auth, permisos o datos productivos.

La entrada sólo imprime el plan sin argumentos. Los argumentos, incluidos
`--apply`, destinos y credenciales, se rechazan antes de importar el plan o
realizar I/O del entorno. No se ejecutó el original ni se copiaron conexiones.

```powershell
node scripts/opening-balance-tests.mjs
node --test --test-reporter=tap scripts/opening-balance-entrypoint-safety.test.mjs
```

Seis casos de guardas y contrato, con 28 invocaciones directas separadas,
verifican rechazo temprano, JSON, copias independientes, canarios y denegaciones
persistentes de I/O. No hay casos funcionales SQL/PGlite. El CI añade únicamente
la guarda que comprueba la entrada, conservando sus controles anteriores.

Producto, SQL, bibliotecas y dependencias siguen iguales. El estado de cada
proceso y su publicación se anotan por separado en `CODEX.MD` local.
