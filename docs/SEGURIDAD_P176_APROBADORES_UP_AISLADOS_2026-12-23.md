# P176: catálogo y rutas de aprobadores UP en una prueba aislada

`scripts/test-up-approver-routing.mjs` ejecuta los motores SQL reales en una única
base PostgreSQL WebAssembly en memoria, con actores y datos sintéticos. No carga
`.env`, no acepta destinos ni opciones de aplicación y no se conecta a una base
externa. La identidad, la reasignación y la solicitud posterior comparten estado.

El original ya utilizaba BEGIN/ROLLBACK, pero leía actores del entorno, cambiaba
centros reales y reinstalaba DDL histórico con TLS sin verificar. Sus expectativas
de una aprobación UP única, rechazo de múltiples UP y ruta interna STANDARD eran
anteriores a las políticas actuales. No se ejecutó ese original.

## Contratos comprobados

Los 22 casos funcionales cubren:

- Opciones y selector de UP, reasignación SELECTED/ALL, cambios posteriores que
  no alteran snapshots de rutas existentes y centros de otra empresa intactos.
- Permiso de editar centros y permiso UP MANAGE en el rol activo; el bypass
  legítimo de administrador en el oráculo UP no elimina el requisito de editar
  centros. Leer auditoría exige UP VIEW por separado.
- Tabla de auditoría con estructura real, cuatro claves foráneas, dos CHECK,
  clave primaria y nueve columnas NOT NULL, conservando su OID. El fallo de
  inserción de auditoría revierte también las reasignaciones del mismo comando.
  Los permisos de escritura directa se comprueban a nivel de tabla y columna.
- Centros internos con reglas y códigos reales; rechazos por empresa, actor,
  dispositivo, sesión Auth, rol, versión o destinatario inactivo sin estado parcial.
- UP directo y fallback, múltiples UP en secuencia y etapa administrativa final.
  Repetir un UP no duplica su etapa; si una persona también es aprobador
  administrativo debe tomar una segunda decisión por esa responsabilidad.
- Ruta interna Finanzas→Administración y ruta tributaria
  Supervisor→Finanzas→Administración, con rechazos fuera de orden y errores de
  configuración sin workflows parciales.
- Rechazo y reenvío de la ruta FINANCE con observaciones anteriores conservadas
  y decisiones nuevas, conforme a la rama que archiva ese historial.
- Once tablas financieras reales estables tras las decisiones observadas de
  las rutas UP directo, múltiples UP, Finanzas y Supervisor Tributario.
  Tesorería legítima no puede ejecutar el pago mientras faltan aprobaciones:
  `pr_execute` rechaza ese estado con SQLSTATE `55000`.

La fixture construye una sola base a partir del catálogo protegido vigente y
añade los tramos reales de CxP, UP/Administración, Finanzas, outbox y sesiones.
No combina dos constructores que recrean motores sobre el mismo esquema. Las
funciones, guardas de fuente, wrappers y controles relevantes se conservan; no
hay stubs de reasignación, routing, auditoría u outbox usados como oráculo.

## Guardas y ejecución

Las seis guardas de entrada comprueban argumentos rechazados antes de importar
fixtures/PGlite, directorio de trabajo ajeno con `.env` sintético, canarios de
credenciales y denegaciones persistentes de PG, red, correo, procesos, workers y
navegador. Las 28 invocaciones explícitas a Node se cuentan aparte. Las dos
repeticiones funcionales de 22 casos no agregan casos únicos nuevos; el hijo
propio del runner de Node se distingue de la actividad del operador.

```powershell
node --test --test-reporter=tap --test-concurrency=1 scripts/test-up-approver-routing.mjs scripts/up-approver-routing-entrypoint-safety.test.mjs
```

El CI añade estas dos entradas sin reducir el orden ni los controles anteriores.
Los preloads, el runtime compartido, los servicios, SQL y dependencias productivos
permanecen sin cambios. Resultados y progreso se registran en `CODEX.MD` local.

## Límites

La suite comprueba los tramos instalados y sus datos sintéticos. No acredita
concurrencia física de PostgreSQL nativo, aceptación de usuarios o proveedores,
el sistema central completo de auditoría ni ejecución real de pagos. El estado
financiero se conserva entre etapas; no se presenta como aceptación contable o
bancaria de producción. P176 completo y los demás puntos del plan siguen abiertos.
