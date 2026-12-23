# P176: bloqueos de fechas de apertura en aislamiento

`scripts/opening-date-trigger-tests.mjs` inspecciona y prueba PostgreSQL WebAssembly
en memoria con filas sintéticas. El original sólo consultaba dos funciones y cinco
triggers, pero cargaba el entorno y abría PG con validación TLS desactivada. No
tenía DML, DDL, rollback ni correo. No se ejecutó contra la base real.

## Funciones y triggers reales

La fixture instala las dos funciones vigentes de octubre que leen `to_jsonb(NEW)`,
los cinco triggers originales de bloqueo duro y el trigger real del diario de
septiembre. Usa el CREATE real de `opening_balance_runs`, con sus restricciones,
estados, defaults, unicidad y claves foráneas. Tres tablas de claves y seis tablas
de documentos mínimas proporcionan las dependencias sintéticas.

Los diez casos únicos verifican cuerpos, SECURITY DEFINER, propietario y
search_path; las cinco vinculaciones, eventos y columnas de UPDATE OF; y fechas
anteriores, iguales y posteriores a la apertura. Incluyen compañías y estados
no POSTED, tolerancia a NULL y formas de fila con diferentes columnas de fecha.
La tolerancia en estas tablas mínimas no implica que documentos productivos
admitan esas filas.

Se distingue el bloqueo suave del diario, que permite entradas de apertura, del
bloqueo duro. Se prueba la ausencia de `is_opening_balance` y la actualización de
una nota sin cambiar la fecha. El setting interno existente se prueba únicamente
como propietario de las funciones: sólo el valor exacto `1` omite el bloqueo.
Esto no acredita autorización de ese setting para usuarios o APIs.

Los rechazos conservan las filas observadas; las secuencias de PostgreSQL quedan
fuera de ese snapshot. La fixture carece de motor de posting, GL y Auth. No se
afirma aceptación de RLS, permisos de negocio o del proceso de apertura completo.
Los parsers CSV/TypeScript de normalización de fechas son otro ámbito.

## Ejecución y guardas

```powershell
node --test --test-reporter=tap --test-concurrency=1 scripts/opening-date-trigger-tests.mjs scripts/opening-date-trigger-entrypoint-safety.test.mjs
```

Seis guardas verifican argumentos rechazados antes de importar la fixture,
directorio ajeno y entorno sintético, y bloqueo persistente de PG, red, correo,
procesos, workers y navegador. Las 28 invocaciones explícitas y las repeticiones
de diez casos en ambos modos se contabilizan aparte. Son dieciséis casos únicos.

El CI añade ambas entradas conservando las anteriores y sus gates. SQL, producto,
dependencias y fixtures compartidas permanecen intactos; no hay operaciones reales.
Publicación, CI y ERP se registran por separado en `CODEX.MD` local.
