# P176: asignación de cuentas de autorretención en una prueba aislada

`scripts/test-autorent-account-assignment-db.mjs` usa PostgreSQL WebAssembly en
memoria y catálogos sintéticos. Conserva la lógica real de los triggers y del
validador de configuración, sin conectarse a PostgreSQL externo ni leer `.env`.

El original ya utilizaba transacción y un savepoint que revertía los datos de
prueba; la opción `--apply` podía confirmar la instalación del DDL. También
seleccionaba una subsidiaria y cuentas del entorno, con TLS sin verificación.
No se ejecutó ese original para preparar este ajuste.

## Implementación y cobertura

La fixture instala el DDL pertinente de subsidiarias, las dos funciones de
validación y su trigger desde `20260929100000_colombia_income_autorent.sql`.
Después instala `20260930120000_autorent_account_assignment.sql`, que contiene
la función y el trigger de asignación. No carga los motores históricos de
facturación ni redefine funciones de la aplicación.

Los triggers mantienen sus nombres reales: `ensure_*` se ejecuta antes de
`validate_*`. Esa secuencia permite comprobar que el rechazo posterior de un
país o una tarifa revierte también los enlaces creados por el primer trigger.
Se comparan los catálogos y enlaces sintéticos completos antes y después.

Los 14 casos funcionales cubren:

- Asignar sólo las dos cuentas seleccionadas, sin vincular todo el catálogo ni
  cambiar otras empresas; conservar la tarifa como factor decimal.
- Reactivar enlaces existentes, no duplicarlos al repetir la actualización y
  conservar enlaces ajenos o anteriores al cambiar o desactivar la selección.
- Rechazar naturaleza, categoría, nivel, estado, capacidad de movimientos y
  clasificación financiera incorrectos en cualquiera de las dos cuentas.
- Rechazar cuentas ausentes, país incompatible y tarifas nulas, fuera del rango
  o NaN sin dejar cambios parciales.
- Aceptar las variantes de identificación de Colombia previstas por el SQL real.
- Conservar metadatos del trigger y las ACL definidas por la migración de
  asignación dentro de esta fixture.

La guarda de entrada tiene seis casos, con 28 invocaciones explícitas a Node.
Repite los 14 casos en ejecución directa y con el runner; esas repeticiones no
son casos funcionales adicionales. Rechaza argumentos antes de importar la
fixture/PGlite y prueba barreras persistentes de entorno, PG, red, correo,
procesos, workers y navegador. Los preloads y el runtime compartidos no cambian.
El hijo interno del runner de Node se distingue de los procesos del operador.

## Ejecución

```powershell
node --test --test-reporter=tap --test-concurrency=1 scripts/test-autorent-account-assignment-db.mjs scripts/autorent-account-assignment-entrypoint-safety.test.mjs
```

El CI incorpora ambas rutas explícitamente y conserva las entradas y los
controles anteriores. Los resultados y el estado de publicación quedan en la
bitácora local `CODEX.MD`.

## Límites

Esta fixture mínima prueba el trigger y el validador, no las API protegidas de
empresas, sus políticas RLS, la facturación ni cálculos fiscales. La API actual
de empresas puede validar enlaces antes de efectuar el UPDATE; aquí no se afirma
que esa API admita cuentas aún no asignadas. Las ACL comprobadas son las que
declara la migración usada, sin una nueva atestación del catálogo productivo.

No se modifican servicios, SQL ni dependencias productivos. No se certifican
concurrencia física de PostgreSQL nativo, operaciones reales o aceptación externa.
Los demás operadores P176 y los pendientes generales del plan mantienen su alcance.
