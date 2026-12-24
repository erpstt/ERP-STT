# P176 — Prueba aislada del trigger de tasas consolidadas

La entrada `scripts/test-consolidated-rate-trigger.mjs` ejecuta exclusivamente una base PGlite temporal con datos sintéticos. Rechaza argumentos antes de importar el fixture; no carga dotenv, clientes PostgreSQL remotos ni credenciales locales.

Se sustituyó el antiguo UPDATE directo conectado por operaciones de las funciones actuales con revisión optimista, permisos A06, vínculo de usuario/sesión/dispositivo y alcance de empresa. La composición conserva el gate nativo y el cierre de auxiliares internos del 23 de diciembre.

Validación local: 10 casos funcionales únicos y 6 guardas, todos aprobados sin omisiones. Cubren recálculo derivado y aislamiento de empresa, rechazo del UPDATE directo, permisos/sesión/dispositivo, revisión obsoleta, períodos cerrados, tasas bloqueadas, creación por trigger de período, auxiliares privados, rollback y fallo atómico del recálculo. El caso de período usa una inserción exclusiva del propietario; no acredita una API cliente de períodos.

Las guardas ejecutan 28 hijos explícitos: 15 argumentos inválidos, 2 modos funcionales positivos, 5 intentos de I/O, 4 comprobaciones de capacidades y 2 importaciones tempranas. Los 20 casos funcionales repetidos por los modos positivos no aumentan los 10 casos únicos.

La CI ejecuta explícitamente la entrada y su guarda junto con las comprobaciones anteriores. Para correrla manualmente: `node --test --test-concurrency=1 scripts/test-consolidated-rate-trigger.mjs scripts/consolidated-rate-trigger-entrypoint-safety.test.mjs`.

Alcance: SQL real sobre datos sintéticos, sin conexiones alojadas, DDL productivo, Auth/SMTP/proveedores reales ni aceptación contable en producción. No demuestra concurrencia física nativa ni cierre global de P176 o de C-02. La prohibición de escritura se compara contra las tablas seleccionadas; las secuencias quedan fuera de las aserciones de rollback.
