# P176 — Asignación aislada de períodos de depreciación

Fecha: 2026-12-24. Árbol autor validado sobre `a47a7e59758fd37e18ca9e5c846adfb07f2de281`.

## Resultado

La ejecución funcional directa pasó **4/4 casos SQL** y las guardas pasaron **6/6**: **10 casos únicos**, sin fallos ni omisiones. Las guardas realizaron **28 invocaciones explícitas de Node**. Sus dos modos positivos repitieron los cuatro casos funcionales: **8 repeticiones**, sin aumentar el conteo único. El hijo implícito del runner de Node no forma parte de las 28 invocaciones explícitas.

Se conserva el contrato del operador original: consultar el preview real para **2026-08-31** y **2026-09-01**, obteniendo períodos distintos. El calendario sintético asignó respectivamente los IDs **9101** y **9102**, con nombres distintos y meses adyacentes de la empresa 1. El preview pasó sin modificar las 25 relaciones financieras/configurativas seleccionadas ni el catálogo de funciones, triggers y ACL comprobado.

También se verificó que un actor nativo con permiso de consulta y sin permiso de creación puede consultar el preview; un dispositivo incorrecto produce `42501`; retirar únicamente el permiso `view` del actor sintético bloquea la consulta. La empresa 2 es una membresía legítima del usuario de prueba: cambiar a ella debe conservar su propio ámbito, sin devolver los períodos 9101/9102 de la empresa 1. Ese cambio autorizado no se considera un acceso que deba ser denegado.

## Calendario y fronteras conservadas

El adaptador reutiliza la composición Opening congelada, con identidad, sesión, dispositivo y frontera A06 nativos sobre actores sintéticos. No modifica ese fixture ni las funciones de negocio. Antes de ajustar el inicio del período sintético 10 de septiembre a octubre, inspeccionó **16 campos de período/FKs reconocidos** y sus columnas DATE en el esquema compuesto, exigiendo **cero referencias financieras a ese período**. La condición es más estricta que permitir referencias con fechas compatibles: cualquier referencia observada detiene el ajuste.

Sólo se modificó el calendario local de prueba y se añadieron agosto y septiembre. Se comprobó **cero solapamientos por filial**, contigüidad de ambos meses, conservación de las otras 24 relaciones del snapshot y huellas idénticas del catálogo. No se borraron filas financieras ni se movieron fechas de activos, asientos, transacciones o GL.

La inspección cubre las FKs y los nombres de campo reconocidos en este esquema compuesto. No certifica un grafo completo de dependencias productivas ni un espejo completo de restricciones. Los snapshots tampoco acreditan rollback de todas las tablas de Auth, secuencias nativas de identidad o estado global.

## Fuentes y evidencia

Las rutas convertidas son [operador](../scripts/test-depreciation-period-assignment.mjs), [adaptador aislado](../scripts/fixtures/setup-depreciation-period-assignment-isolated.mjs) y [guardas](../scripts/depreciation-period-assignment-entrypoint-safety.test.mjs). El operador alojado original quedó archivado como no ejecutado.

Se conservaron **401 pins de fuente**, incluidos los **311 SQL históricos** que los loaders leen dinámicamente; los pins y la lista histórica permanecieron iguales antes y después de las ejecuciones. El único cambio tras el PASS funcional fue fijar el contador de la guarda a cuatro y añadir su comentario de freeze.

Los recibos privados permanecen en `.local-tools/` del workspace principal:

- `nine-hour-depreciation-period-engine-frozen-manifest-20261223-221038.json`: SHA256 `b20aa5bedd594e8834bda9784af5909333b00ef6d15412a2886fbc1d1eb53967`.
- `nine-hour-depreciation-period-guards-author-1-20261223-221038.json`: SHA256 `f2d9f5d2946da830c5eabe99093eb08f0ff48f3af1cb851d8cf26f08da1f9d1a`.

## Límites y vigencia

**Cero ejecución alojada:** las pruebas usan PGlite local y contexto sintético, sin credenciales reales, Auth real, datos de negocio alojados ni DDL remoto. Este paquete acredita asignación y permisos del preview; **no acredita importes, posting, precisión monetaria ni concurrencia física**. La precisión monetaria validada en otros paquetes no se atribuye a este operador.

Los procesos directos conocidos finalizaron y los dos prefijos temporales comprobados quedaron vacíos; esto no describe el inventario global del PC. La lease local se liberó.

Los freezes corresponden únicamente al árbol y a las fuentes identificadas. Una alineación posterior de main, o una versión/nombre equivalente de migración generada al aplicar cambios remotos, requiere reconciliar pins, referencias y alcance en el nuevo workspace antes de atribuirle estos resultados. Los recibos actuales se conservan íntegros y no sustituyen la validación del árbol posterior.
