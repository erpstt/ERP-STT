# P176 — Inspección offline del esquema de presupuesto

`scripts/inspect-budget-schema.mjs` ahora entrega una vista previa JSON y rechaza todos los argumentos antes de importar su módulo de datos. Se eliminó la conexión automática con dotenv y PostgreSQL y el TLS sin verificación. No hay modo de ejecución remota.

Conserva como texto la consulta original de conteos de `budget` y `budget_line` y resolución de `public.presupuestos_encabezado`. Las tres tablas se marcan NOT_CHECKED y el plan NOT_EXECUTED. No se consultó una base ni se obtuvieron conteos; este cambio no certifica su esquema ni una migración de presupuesto.

Validación: 6 guardas/contratos aprobados, sin fallos u omisiones, y 28 hijos explícitos: 15 argumentos inválidos, 1 CLI positivo, 1 contrato de datos inmutable, 5 pruebas de I/O, 4 capacidades y 2 importaciones tempranas. Cero casos SQL/PGlite. La CI añade sólo la guarda; la entrada es una CLI de plan, no una prueba SQL.
