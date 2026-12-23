# P176: metadatos de base y momento de retenciones aislados

`scripts/tax-withholding-base-tests.mjs` comprueba metadatos y consistencia con
PostgreSQL WebAssembly en memoria y datos sintéticos. El original realizaba tres
SELECT sobre una base del entorno, cargaba `.env` y usaba TLS sin verificar; no
tenía escrituras, DDL, rollback ni SMTP. No se ejecutó ese original.

## Esquema y comportamiento reales

La fixture instala las declaraciones reales de `tax_agencies`, `tax_types` y
`tax_codes` del catálogo inicial, con dependencias sintéticas sólo de claves en
`countries` y `subsidiaries`. Conserva PK, FK, restricciones de tarifa y el flag
`is_withholding NOT NULL DEFAULT false`. Instala las columnas históricas parciales
y después ejecuta las dos migraciones reales de base y momento de retenciones
para comprobar su backfill y limpieza sobre datos propios.

Los diez casos funcionales comprueban metadatos, defaults, seis combinaciones
válidas de base/momento, rechazos nativos de etiquetas inválidas, flag NOT NULL,
backfill, limpieza de no-retenciones y diagnóstico sin modificar el conjunto
observado. Las restricciones SQL y la nulabilidad se conservan como las declara
la fuente; no se sustituyen por validaciones falsas.

## Precisión sobre NULL

Los CHECK reales permiten UNKNOWN cuando una retención tiene base o momento
NULL. El diagnóstico anterior con `NOT IN` también omitía esas filas. La nueva
suite demuestra ese comportamiento y prueba un diagnóstico de completitud que
usa `IS TRUE`/`IS NOT TRUE` para señalar la configuración incompleta.

Esto es una mejora del diagnóstico y de la evidencia de pruebas. No se cambia
el SQL productivo ni se afirma que la base real ya rechace esos NULL. Cualquier
cambio de esa política requiere revisar consumidores y datos existentes; esta
conversión no lo aplica ni da por resuelto ese límite.

## Guardas y ejecución

Las seis guardas comprueban argumentos rechazados antes de importar fixtures o
PGlite, directorio ajeno con `.env` sintético y canarios, y denegaciones persistentes
de PG, red, correo, procesos, workers y navegador. Son 28 invocaciones explícitas
a Node, contabilizadas aparte. Sus dos modos funcionales repiten sólo los diez
casos y no agregan casos únicos nuevos. Se distingue el hijo propio del runner.

```powershell
node --test --test-reporter=tap --test-concurrency=1 scripts/tax-withholding-base-tests.mjs scripts/tax-withholding-base-entrypoint-safety.test.mjs
```

El CI añade ambas entradas preservando las anteriores y sus controles. El runtime
de aislamiento y las bibliotecas compartidas permanecen intactos. Resultados y
estado de publicación quedan en `CODEX.MD` local.

## Límites

La fixture acredita metadatos y consistencia sintética de cinco tablas. No instala
Auth, roles de negocio, RLS, facturación, colas ni un motor de cálculo fiscal; no
certifica esos ámbitos ni datos productivos. No se modifican servicios, SQL,
dependencias o fixtures compartidas, y no se realizaron operaciones reales. El
resto del plan P176 permanece abierto.
