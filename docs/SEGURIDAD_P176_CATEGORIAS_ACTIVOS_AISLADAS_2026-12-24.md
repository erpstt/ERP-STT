# P176: categorías de activos fijos con CRUD aislado

Fecha: 24 de diciembre de 2026. Estado: validado localmente; publicación y CI se registran por separado.

## Cambio y composición

El operador conectado original de 2063 bytes se reemplazó por pruebas automatizadas en PGlite con datos sintéticos. La copia original permanece en evidencia privada y nunca se ejecutó durante esta conversión. Se rechazan argumentos antes de importar fixtures y se conservan las barreras de credenciales, archivos de entorno, red, correo, procesos, workers y navegador.

Rutas propias:

- [CRUD manual](../scripts/test-asset-categories.mjs).
- [Composición](../scripts/fixtures/setup-asset-categories-isolated.mjs).
- [Guardas](../scripts/asset-categories-entrypoint-safety.test.mjs).

Se importa la composición AUTO congelada con SHA-256 canónica af51640f66c345c59b64f8603052ac0f26ad12fef066bf03c102f93a12396821, validando UTF-8 y normalizando únicamente CRLF a LF. Sus ocho casos AUTO pertenecen a otra cohorte y no se cuentan nuevamente como los 18 casos de CRUD manual. La fixture AUTO y la de apertura permanecen sin cambios.

La configuración adicional consiste en tres cuentas y sus vínculos activos, creados como semillas owner en la filial sintética. Sus grupos se copian de cuentas devueltas por las opciones reales. Se comprueba ausencia previa de IDs y códigos, y se comparan todas las filas y vínculos preexistentes completos, además de los catálogos de funciones, triggers y ACL. Estas semillas no acreditan la API de creación de cuentas.

## Cobertura observada

- 18 padres SQL y 6 padres de guardas aprobados: 24 casos únicos; 0 fallos, omitidos, cancelados o TODO en el cierre.
- 28 invocaciones explícitas de Node. Los dos modos funcionales repiten los mismos 18 casos: 36 ejecuciones repetidas, sin nuevos casos únicos. El hijo implícito del runner nativo queda fuera del contador de 28.
- 400 fuentes verificadas antes y después del directo, 401 durante las guardas; lista y hash de 311 migraciones leídas por los loaders históricos sin cambios.
- Snapshots de 29 relaciones elegidas y rollback de todas las categorías y activos creados por los ensayos.

Las opciones, creación manual, búsqueda, actualización, inactivación, eliminación y catálogo genérico usan los contratos protegidos actuales. Se prueba el método no depreciable, validación numérica y de grupos contables, ámbito de empresa, permisos independientes de ver, crear, editar y eliminar, rol activo, sesión, dispositivo, membresías y cierre de delegados privados y escrituras directas.

Para probar una categoría en uso se crean una categoría y un activo propios mediante save_asset_category y save_fixed_asset reales. Los seis cambios de definición contable —cuentas de activo, depreciación y gasto, método, vida útil y residual— deben fallar con SQLSTATE 55000, mensaje esperado y fase asset_master_private.save_validated_category. La descripción y la inactivación permitidas conservan intacta la ficha del activo propio.


## Esquema completado y resultado previo

El primer directo registró 17 aprobados de 18; el rechazo de un código manual duplicado no ocurrió porque la tabla sintética heredada omitía dos índices únicos. Ese recibo, TAP y sus 400 pins permanecen congelados. La consulta de pg_catalog realizada por el coordinador confirmó que ambos índices ya existen en producción y coinciden con el SQL versionado de septiembre 3.

La nueva fixture agrega únicamente los CREATE UNIQUE INDEX originales de asset_category_subsidiary_name_idx y asset_category_subsidiary_code_idx: nombre en minúsculas y código en mayúsculas por subsidiaria, con sus predicados originales. Antes exige ausencia de índices nominales o equivalentes y cero duplicados según esas expresiones. Después verifica sólo dos índices nuevos, únicos, válidos, listos, btree, columnas, expresiones y predicados exactos; mantiene iguales PK previa, filas, columnas, funciones, triggers y ACL. No se deduplicó ni modificó ninguna fila para crear los índices.

El segundo directo aprobó 18/18; el duplicado produjo 23505 como exige el esquema actual. Este ajuste no ejecutó DDL en producción; la consulta externa se limitó al catálogo. AUTO, apertura y motores permanecen intactos.

Antes del primer ensayo, la revisión también corrigió dos expectativas: el trigger conserva el código existente al editar, y un payload con subsidiaria diferente debe rechazarse atómicamente con 42501. No se cambiaron esos contratos para acomodar los ensayos.

## Límites y evidencia

Este operador prueba CRUD manual de configuración. No acredita UI ni exportaciones, motores de capitalización, depreciación, deterioro, revaluación o bajas. La creación del activo propio valida sólo el contrato del maestro necesario para comprobar la categoría en uso. La generación AUTO conserva su cohorte independiente.

Los snapshots excluyen secuencias identity y no constituyen auditoría global de todas las relaciones. No se acredita concurrencia física, aceptación fiscal ni proveedor alojado. No se crearon usuarios reales de Auth ni se conectó el operador a bases reales. Todos los CRUD de categorías y activos corresponden a registros sintéticos propios del ensayo.

Evidencia privada:

- Funcional final: nine-hour-asset-categories-functional-v2-3H9EAd, recibo SHA-256 ed2ae56aa87943ca002ce322eb2e333900e8d125834f478d7d7e16d129a8bee6e y TAP 9aed174628732799582bf6366da644dad3f62d97b62e59cec7550fe872a71fea.
- Freeze: nine-hour-asset-categories-engine-frozen-manifest-20261223-221038.json, SHA-256 bc1e35feefaa9ad4920e8b7270d19d6ca1813146b6fa52fd6cc1ecde7fd27ef8.
- Guardas: nine-hour-asset-categories-guards-author-1-20261223-221038.json, SHA-256 d2f188bd5a7d186dddf61504e94e034fc5fa647fdb458a348b9987637ccc95d7.
- Primer fallo: nine-hour-asset-categories-functional-UCuZPG, recibo SHA-256 9641e06522234595e8176a64997d53762f7eb0e27611d16dbad55d3d55161db3 y TAP 24ff3af1d081766482d8fd048cde6f2d94ad67f5a28c143b230201e02bdfc3a4.

Los harness registraron cierre exitoso de los PID propios 6120 y 18932. La lease exclusiva quedó liberada; estas afirmaciones no describen otros procesos del equipo.
