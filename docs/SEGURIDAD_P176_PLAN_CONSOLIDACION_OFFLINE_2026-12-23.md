# P176: plan offline de metadatos de consolidación

`scripts/test-financial-consolidation.mjs` genera un plan JSON y no ejecuta
consolidaciones ni SQL. El original cargaba el entorno, abría PG con TLS sin
verificación y consultaba metadatos; no tenía DML ni rollback. Sus consultas
contaban tres tablas, seis nombres de función y dos códigos del catálogo de
permisos. No comprobaban comportamiento financiero, aunque la salida añadía
indicadores de controles como verdaderos.

El plan conserva las consultas y expectativas de ese contrato histórico, con
estados `NOT_EXECUTED` y `NOT_CHECKED`. Los nombres de los controles pendientes
no se presentan como resultados aprobados. La presencia de objetos en catálogo
tampoco demostraría autorización, traducción, CTA, bloqueo de publicación o
corrección de una consolidación. Este ajuste no declara cierre de C-03.

La entrada sin argumentos imprime el plan. Cualquier argumento, incluido
`--apply`, se rechaza antes de importar el módulo del plan o leer el entorno.
No hay destino de conexión, credenciales, resultados de catálogo simulados ni
ejecución del operador original.

```powershell
node scripts/test-financial-consolidation.mjs
node --test --test-reporter=tap scripts/financial-consolidation-entrypoint-safety.test.mjs
```

Seis casos de guardas y contrato, con 28 hijos directos separados, comprueban
rechazos tempranos, JSON offline, copias independientes del plan, canarios y
denegaciones de I/O. No hay casos funcionales SQL/PGlite. El CI incorpora sólo
la guarda, que prueba la entrada CLI; mantiene los demás archivos y gates.

Producto, SQL y dependencias permanecen iguales. Resultados, publicación y
verificación se registran separadamente en `CODEX.MD` local.
