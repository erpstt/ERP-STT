# P176 — Depósitos bancarios en una base aislada

La entrada `scripts/test-bank-deposit-rollback.mjs` deja de usar PostgreSQL conectado y dotenv. Rechaza argumentos antes de cargar un fixture PGlite temporal; todas las identidades, sesiones, empresas y operaciones son sintéticas.

La composición usa el writer protegido, el asignador real de numeración y el motor GL existente. Conserva funciones, OID, eventos y permisos heredados: el trigger GL ya estaba instalado y no se duplica ni reemplaza. Se comprueba el número y contador esperados para impedir que el fallback de fecha se interprete como cobertura del asignador real.

Validación: 13 casos funcionales y 6 guardas aprobados, sin fallos u omisiones. Comprueban depósito/asiento/GL balanceado, decimales, rollback explícito, tasas e importes inválidos, bancos/cuentas/monedas/ubicaciones de otra empresa, membresía de ubicaciones, períodos, identidad/sesión/dispositivo, permisos de creación, rechazo de engines privados y DML directo, lecturas por empresa y fallo atómico posterior al cambio bancario.

Se comparan once relaciones seleccionadas: depósito, líneas, banco, transacción bancaria, transacción, journal, líneas, GL, soporte, number_sequences y contextos privados del asignador. No se afirma cobertura de todas las secuencias de identidad ni auditoría de actores.

Las guardas prueban 28 hijos explícitos: 15 rechazos de argumentos, 2 modos positivos, 5 bloqueos de I/O, 4 capacidades y 2 importaciones tempranas. Los 26 casos repetidos en ambos modos no se suman a los 13 funcionales únicos. El fallo inicial de preparación por trigger existente se conservó; tras corregir la composición se repitieron sólo las pruebas afectadas.

La CI añade explícitamente la entrada y la guarda, manteniendo los controles previos. Ejecución manual: `node --test --test-concurrency=1 scripts/test-bank-deposit-rollback.mjs scripts/bank-deposit-rollback-entrypoint-safety.test.mjs`.

No hay DDL productivo, conexiones alojadas, Auth/SMTP real, aceptación fiscal, concurrencia PostgreSQL física ni cierre global de P176 o C-02. Las pruebas usan datos fuera de CR/DR; no certifican el negocio en producción.
