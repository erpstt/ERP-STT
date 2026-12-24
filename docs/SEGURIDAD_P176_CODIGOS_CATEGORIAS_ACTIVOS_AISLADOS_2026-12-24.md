# P176 — Códigos automáticos de categorías de activos en aislamiento

Fecha: 2026-12-24. Árbol autor validado sobre `a47a7e59758fd37e18ca9e5c846adfb07f2de281`.

## Resultado aceptado

La cohorte final pasó **8/8 casos SQL** y **6/6 guardas**: **14 casos únicos**, sin fallos ni omisiones en esas ejecuciones finales. Las guardas realizaron **28 invocaciones explícitas de Node**. Dos modos positivos repitieron los ocho casos funcionales: **16 repeticiones**, excluidas del conteo único. El hijo implícito del runner de Node tampoco forma parte de las 28 invocaciones explícitas.

Se conserva el contrato original: obtener las opciones contables reales, enviar `code: AUTO` a `public.save_asset_category` y comprobar `CAT-ACT-######` en una categoría sintética nueva. La ejecución observó `CAT-ACT-000001`. También verificó códigos distintos en dos creaciones, conservación del código al editar una categoría nueva, opciones/reportes sin escrituras, permisos nativos, aislamiento por empresa, datos inválidos y atomicidad ante un fallo posterior a la asignación real.

## Motor y autorización

El adaptador reutiliza Opening congelado sin editarlo. Compara el generador ya instalado con la definición vigente de `20261012150000_opening_fixed_asset_auxiliary.sql`: MD5 del cuerpo normalizado LF **`464bc7fdfd9af5af3e08a9c9baa36159`**. El trigger existente `category_code` conserva su binding, máscara de evento **23** y estado habilitado `O`. No se ejecutó nuevamente la migración, su backfill, DROP o NOTIFY, ni se reemplazó el generador o los escritores privados.

Se comprobaron la frontera A06 vigente, ausencia de `legacy:all` y su CHECK, el gateway público disponible para `authenticated`, su cierre para `anon`/`service_role`, y el alias privado del escritor y los permisos directos INSERT/UPDATE de categoría cerrados para el actor. Un rol sólo de consulta, un dispositivo incorrecto, un payload de otra empresa, la edición de la categoría nueva desde otra empresa y la revocación de `create` fueron rechazados con sus controles reales. La membresía legítima en la empresa 2 se conserva; no se interpreta como una prohibición de usar sus propios datos.

Los ensayos comparan las **25 relaciones financieras/configurativas seleccionadas**. Las operaciones de categoría conservan las otras 24 y las filas completas de las categorías preexistentes. El fallo tardío usa únicamente un trigger/helper auxiliar propio sobre INSERT de nombre sintético; exige que el código real ya tenga el formato esperado antes de emitir `P1768`. Se retiran sólo esos auxiliares, se reintenta por la API real y se comprueba el rollback seleccionado.

## Configuración sintética necesaria

El fixture heredado de facturas de proveedor cambia la cuenta 203 al grupo 501, que no cumple el filtro real de depreciación/amortización. Se mantuvieron ambas filas intactas. Para proporcionar entradas válidas a las opciones actuales se sembraron sólo tres filas locales nuevas, con preassert de ausencia de colisiones:

- Grupo **910203**, con nombre sintético que satisface el filtro contable vigente.
- Cuenta **910203**, código **519903**, activa y elegible para gasto de depreciación.
- Vínculo activo de esa cuenta con la empresa **1**.

La opción pública real expuso la cuenta nueva. Se compararon íntegramente las **23 cuentas**, **4 grupos** y **21 vínculos** preexistentes antes y después, con hashes idénticos, además de las otras relaciones y del catálogo de funciones/triggers. Estas semillas son configuración del entorno PGlite; **no acreditan las APIs de creación de cuentas o grupos**.

## Intentos previos y evidencia

Tres intentos anteriores quedaron preservados con sus fuentes, recibos y logs, **sin cobertura aceptada**. Se corrigieron una referencia obsoleta a Sep3 frente a Oct12, la falta de una cuenta de gasto elegible en el fixture y dos aserciones que usaban `snapshot.n` en lugar del contrato real de Opening `snapshot.count`. Las correcciones conservaron los filtros y motores reales; los conteos finales verifican enteros.

Las rutas son [operador](../scripts/test-auto-asset-category-code.mjs), [composición aislada](../scripts/fixtures/setup-auto-asset-category-code-isolated.mjs) y [guardas](../scripts/auto-asset-category-code-entrypoint-safety.test.mjs). El operador alojado original quedó archivado como no ejecutado.

Se conservaron **401 pins** y la lista de **311 nombres SQL históricos** leídos dinámicamente; ambos permanecieron iguales durante las ejecuciones finales. El único cambio tras el PASS funcional fue el contador de guarda `undefined` a ocho y su comentario de freeze. Los recibos privados permanecen en `.local-tools/` del workspace principal:

- `nine-hour-category-code-engine-frozen-manifest-20261223-221038.json`: SHA256 `8180c81cdbb93e45673d8bfa847f63708ac9339d3a9358c37ca571ce51be3216`.
- `nine-hour-category-code-guards-author-1-20261223-221038.json`: SHA256 `f3ca9f529dd3162f44374bc8d8d022311ccc2122facaa8e1356e300f9ae03813`.

## Límites y vigencia

El alcance es el **rango sintético normal** de categorías nuevas. Quedan fuera la rama histórica `CAT-LEG` para UPDATE con código vacío, el backfill, el agotamiento del espacio de seis dígitos, la concurrencia física, el rollback de IDs nativos y el estado completo de Auth/secuencias/global. No se acreditan importes ni posting monetario, ni ejecución alojada con Auth o datos de negocio reales.

Los cinco procesos directos propios conocidos finalizaron, los dos prefijos temporales comprobados quedaron vacíos y la lease se liberó. No se infiere un estado global del PC.

Los freezes se conservan íntegros y pertenecen al árbol identificado. La alineación posterior de versiones o nombres oficiales de migración, incluida la coordinación de la versión MCP `20261224071301`, debe reconciliar las clausuras y la evidencia en el nuevo workspace; estos recibos no acreditan automáticamente ese árbol posterior. Este paquete no ejecutó DDL remoto ni modificó Opening, SQL productivo, CI, Git, CODEX o ledger.
