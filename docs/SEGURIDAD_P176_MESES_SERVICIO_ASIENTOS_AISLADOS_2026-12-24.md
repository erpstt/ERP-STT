# P176 — Mes de servicio de asientos y CSV aislados

`scripts/test-journal-service-month-auto-db.mjs` rechaza argumentos antes de importar un entorno PGlite temporal. Sustituye la conexión PostgreSQL/dotenv por datos sintéticos y funciones actuales con identidad, sesión, dispositivo y retiro A06. Usa numeración real y el primer DO original de septiembre que cambia su callsite; excluye el DO de reparación de datos y verifica que no se use el fallback de fecha. Conserva las huellas, OID, ACL y bindings del GL heredado y añade sólo las definiciones, columnas, llaves y vínculos faltantes de la composición.

Se ejercitan ASI_DIA, ASI_NOM, ASI_LIQ, ASI_UTI, ASI_COS y ASI_PEN mediante creación/edición y confirmación CSV actual. Los cinco tipos automáticos derivan sus meses; los pendientes conservan meses y países explícitos. APERTURA con transacción vinculada conserva su excepción. La tasa CSV sigue el control automático vigente, en vez de exigir la tasa obsoleta de la plantilla original.

Validación: 21 casos únicos aprobados: 19 SQL actuales, uno de normalizadores TypeScript extraídos exactamente del código vigente y un contrato histórico UPDATE de selección/idempotencia. Este último usa tres tablas mínimas y un sentinel; se cierra antes del motor actual y no acredita backfill de GL, reparación operacional, supresión de triggers ni DDL histórico. Los casos actuales cubren revisión de helpers, dimensiones, permisos/empresa/períodos, proof CSV, rollback y fallo atómico de GL.

Al cambiar un tipo automático a pendiente, se conserva la numeración histórica y se exige journal_type PEN explícito. La función header actual no propaga transaction_type_id en UPDATE; no se altera el motor ni se afirma esa propagación. La composición verifica los campos y llaves requeridos por las funciones probadas, sin declararse espejo de las 77 restricciones observadas del esquema productivo.

También aprobaron 6 guardas con 28 hijos explícitos. Sus modos positivos repiten 42 casos (38 SQL actuales, 2 TS y 2 contratos históricos), contabilizados aparte. La evidencia conserva seis intentos previos de composición fallidos y el posterior PASS; no son casos adicionales. Sin aceptación de adjuntos, reversión API, concurrencia física PostgreSQL, Auth/SMTP/proveedor ni negocio alojado. Cero DDL productivo; aplicación, SQL productivo y dependencias permanecen sin cambios.

La CI añade la entrada y su guarda. Ejecución manual: `node --test --test-concurrency=1 scripts/test-journal-service-month-auto-db.mjs scripts/journal-service-month-auto-entrypoint-safety.test.mjs`.
