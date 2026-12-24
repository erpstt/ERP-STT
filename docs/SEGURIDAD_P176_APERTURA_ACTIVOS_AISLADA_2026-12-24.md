# P176 — Apertura de activos fijos en ejecución aislada

Fecha: 2026-12-24. Base del entorno autor: `a47a7e59758fd37e18ca9e5c846adfb07f2de281`.

## Resultado comprobado

La cohorte funcional directa pasó **22/22 casos**, sin fallos ni omisiones: **21 casos SQL actuales** y **un contrato CTE de FX histórico separado**. Las guardas pasaron **6/6**, con **28 invocaciones explícitas de Node**. Dos modos positivos repitieron 44 casos (42 SQL y dos contratos CTE); esas repeticiones no aumentan los 22 casos únicos. El hijo implícito del runner de Node queda fuera de las 28 invocaciones explícitas.

El entorno carga los escritores reales de apertura y costos pendientes, la identidad/sesión/dispositivo nativos, la frontera A06, la numeración manual real y su callsite protegido, y los wrappers vigentes de depreciación. Se conservaron los cuerpos y permisos de las funciones protegidas. Los bindings reales `journal_transaction_sync` y `journal_line_gl_impact_sync` conservaron sus OID y estados habilitados, con máscaras de evento **23** y **29**, respectivamente.

Los escenarios actuales cubren cálculo lineal/SYD, conciliación, snapshots y dimensiones FX, publicación única, numeración AUTO, trazabilidad e historial inicial, bloqueos de activos/depreciación/asientos/transacciones, rechazo del reverso genérico, actores/dispositivos/empresas y permisos, períodos cerrados, datos inválidos, repetición idempotente, reverso integral, reapertura con números únicos, depreciación posterior y atomicidad ante fallos. Los snapshots de rollback abarcan **25 relaciones seleccionadas**.

## Integridad del motor y ACL

Se compararon los siguientes MD5 de cuerpo con la metadata actual obtenida mediante lectura de catálogo. Se normalizaron saltos CRLF a LF al calcular el hash; estos hashes identifican la fuente, no constituyen una aceptación productiva.

| Firma | MD5 del cuerpo | EXECUTE de roles de aplicación |
| --- | --- | --- |
| `public.opening_balance_post_before_opening_pending(bigint)` | `f9b8a7df21bd5aa22bc8db38cbaac3b6` | anon, authenticated y service_role: denegado |
| `public.opening_fixed_asset_reconciliation(bigint)` | `077cb119796c6bb72c84c15034671132` | los tres: denegado |
| `public.opening_balance_post(bigint)` | `958be6023a01da633c0ceb47a7f1c455` | authenticated: permitido; anon y service_role: denegado |
| `opening_balance_private.opening_balance_post(bigint)` | `291f2388ea53500ea69c78c87ad098e5` | los tres: denegado |

Las cuatro funciones mantienen `SECURITY DEFINER`. Sus `search_path` fijados fueron, en el mismo orden: `public, pg_temp`; `public`; `pg_catalog, public, pg_temp`; `public, pg_temp`. Los escenarios también comprobaron las fronteras de identidad y autorización del gateway público.

## Corrección del payload FX y evidencia

El primer intento quedó registrado con 21 aprobados y un fallo: el payload sintético omitía `debitFx`/`creditFx`, exigidos por el contrato actual. Se corrigieron exclusivamente las dos filas de prueba: **25 locales frente a 10 originales** en cada lado, con los lados opuestos en cero. La cohorte final conservó el total balanceado **1225**, cinco líneas y el snapshot de tasa histórica **2.5**. El motor fija la proporción entre importes explícitos; este resultado no acredita una consulta al catálogo spot, aunque exista una tasa sintética sembrada. No se modificó el motor ni se desactivaron sus controles para resolver el fallo.

Los 146 pins de fuente permanecieron iguales durante la cohorte final y durante las guardas. El único cambio después del PASS funcional fue fijar el contador de la guarda a 22 y añadir su comentario de congelación. No hubo stderr, destinos externos ni temporales remanentes de los prefijos propios. Los procesos directos conocidos finalizaron; esta comprobación no describe el inventario global del PC.

Las fuentes son [entrypoint](../scripts/test-opening-fixed-assets-db.mjs), [composición aislada](../scripts/fixtures/setup-opening-fixed-assets-db-isolated.mjs) y [guardas](../scripts/opening-fixed-assets-db-entrypoint-safety.test.mjs). Evidencias privadas conservadas en `.local-tools/` del workspace principal:

- `nine-hour-opening-assets-engine-frozen-manifest-20261223-221038.json`: SHA256 `c3597e2652ffe20bce7216449b9e9920c80a5b9d4fccb6594dda591e9169a58f`.
- `nine-hour-opening-assets-guards-author-1-20261223-221038.json`: SHA256 `b1a356dc99ec7d49d48ecd9afac64a37a9e1a733d5c33d60fc5e722b76bbdec4`.
- Los recibos y logs `functional-v1`, `functional-v2` y `guard-v1` mantienen el fallo original y las ejecuciones finales por separado.

## Alcance pendiente

El retrofit histórico positivo de activos auxiliares queda **pendiente**: no se demostró una precondición legítima mediante la API pública que lo haga alcanzable sin alterar hechos históricos. Se aceptaron su rechazo natural y la ausencia de un segundo asiento, sin borrar activos, mover fechas ni modificar GL para forzar el positivo. El wrapper actual de depreciación por corte y su parche del mes original están conservados, pero la rama de complemento `cut` queda **sin acreditar**.

El contrato FX separado ejecuta únicamente el CTE `existing` original en tablas mínimas sintéticas y verifica filtros e importes 472.5/52.5; no sustituye la aceptación del helper completo ni una reparación operativa histórica. El esquema compuesto contiene las columnas y llaves necesarias para estas rutas, sin afirmar un espejo completo de restricciones productivas. Los snapshots de rollback no incluyen todas las relaciones ni secuencias nativas de identidad.

**Cero DDL productivo y cero Auth real:** la ejecución usa PGlite local y actores, compañías y sesiones sintéticos. No acredita SMTP, datos de negocio alojados, concurrencia física ni flujos productivos. Las consultas de catálogo realizadas por el coordinador fueron de solo lectura, sin filas de negocio ni invocación de motores.
