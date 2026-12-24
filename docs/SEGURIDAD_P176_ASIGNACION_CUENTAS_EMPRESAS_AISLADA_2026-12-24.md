# P176 — Catálogo de cuentas y asignaciones en una base aislada

`scripts/test-chart-account-subsidiaries-db.mjs` rechaza argumentos antes de importar una base PGlite temporal y deja de cargar PostgreSQL conectado o dotenv. Usa los RPC actuales, numeración real e identidad/sesión/dispositivo con retiro A06; incorpora sólo los cuatro helpers y dos bindings de alcance que faltaban en la composición. Conserva las funciones, ACL y triggers heredados, sin replay de backfill.

El contrato de escritura de este maestro global exige administrador del rol activo mediante app_is_admin. Un administrador con una sola empresa puede gestionar asignaciones de otras empresas; no se inventa un límite por empresa activa ni un permiso de matriz que el catálogo no utiliza. Las lecturas no administrativas filtran las asignaciones por las empresas del usuario.

Validación local: 15 casos funcionales y 6 guardas, todos aprobados sin omisiones. Cubren numeración, selección única y ausencia física de vínculos no elegidos, conservación de flags/override FX, datos inválidos, fallo atómico con auditoría, identidad y revocación, DML directo, alcance de líneas/GL y contrapartidas tributarias, excepciones de reversos enlazados y rollback. El CHECK del maestro rechaza accepts_entries=false; los casos del trigger GL usan cuentas inactivas, resumen o desasignadas, sin atribuir al trigger la protección del CHECK.

Las guardas ejecutan 28 hijos explícitos. Los dos modos positivos repiten 30 casos en total y no aumentan los 15 funcionales únicos. El primer intento conservado tuvo dos expectativas corregidas: la lectura de historia para el oracle se hace como propietario, sin ampliar grants, y la cuenta no posteable conserva su CHECK actual.

Los snapshots abarcan dieciséis relaciones seleccionadas. La historia FX, journal y GL almacenada es un sentinel sintético de conservación: no se ejecuta el motor de revaluación ni se certifica posting completo. Los triggers de alcance se prueban con escrituras sintéticas directas; no se afirma rollback de secuencias de identidad, auditoría global, concurrencia física PostgreSQL ni aceptación productiva/Auth real. Las asignaciones pueden retirar cuentas usadas; sólo los reversos históricos enlazados de la misma empresa conservan la excepción probada.

La CI añade la entrada y su guarda. Ejecución manual: `node --test --test-concurrency=1 scripts/test-chart-account-subsidiaries-db.mjs scripts/chart-account-subsidiaries-entrypoint-safety.test.mjs`. Cero DDL productivo y sin cambios en aplicación, SQL productivo o dependencias.
