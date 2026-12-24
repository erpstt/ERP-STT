# P176: reportes de activos fijos con SQL aislado

Fecha: 24 de diciembre de 2026. Estado: validado localmente; publicación y CI se registran por separado.

## Cambio

El operador conectado de 1380 bytes se reemplazó por pruebas automatizadas en PGlite con datos sintéticos. Rechaza argumentos antes de importar fixtures, usa identidad nativa con sesión, dispositivo, rol activo y subsidiaria, y no carga archivos de entorno ni conecta a servicios externos. La copia original está preservada en evidencia privada y nunca se ejecutó durante esta conversión.

Rutas propias:

- [Operador SQL](../scripts/test-fixed-asset-reports.mjs).
- [Composición aislada](../scripts/fixtures/setup-fixed-asset-reports-isolated.mjs).
- [Guardas de entrada](../scripts/fixed-asset-reports-entrypoint-safety.test.mjs).

La composición reutiliza sin cambios la fixture congelada de apertura de activos fijos. Agrega el helper real de conciliación de octubre 12 con su ACL, la columna de reversión requerida y el helper/delta de reportes de noviembre 19. Extractores estrictos delimitan las definiciones versionadas. Sólo cambian los dos cuerpos privados de reportes esperados; se conservan sus OID, propietario, ACL y atributos, además de las demás funciones, triggers y columnas heredadas. No se ejecuta el DDL histórico completo.

## Cobertura observada

- 16 padres SQL aprobados y 6 padres de guardas aprobados: 22 casos únicos; 0 fallos, omitidos, cancelados o TODO en el cierre.
- 28 invocaciones explícitas de Node en guardas. Los dos modos funcionales repiten los mismos 16 casos: 32 ejecuciones repetidas que no agregan casos únicos. El hijo implícito del runner nativo queda fuera del contador de 28.
- 400 fuentes verificadas antes y después del funcional directo; 401 durante las guardas al agregar su propia fuente. Se conserva la lista y hash de 311 migraciones que leen dinámicamente los loaders históricos.
- Snapshots de 29 relaciones elegidas, incluyendo las tres tablas auxiliares y la configuración de libros contables. Se comprueba ausencia de cambios durante los reportes y rollback del trabajo sintético de apertura y depreciación.

Se validan los ocho arrays originales: assets, depreciations, movements, reconciliation, projection, impairments, disposals y assetOptions. Apertura, reversión de apertura y depreciación periódica usan sus motores reales. Se comprueban acumulados y período a seis decimales, proyección, conciliación del libro primario activo, fechas, aislamiento de subsidiaria, rol activo, identidad nativa y cierre de delegados privados.

El contrato vigente de assetId filtra assets y depreciations. Los demás arrays mantienen su alcance de subsidiaria y sus filtros de fecha particulares. Las semillas owner de deterioro, revaluación, baja y GL de otros libros son únicamente oráculos de lectura.


## Intentos conservados y correcciones

El primer intento registró 14 aprobados de 16 y permanece congelado con sus pins, recibo y TAP. Se corrigieron dos elementos propios del ensayo: la fecha del UNION sintético de GL se tipó explícitamente como DATE; la expectativa de reversión se alineó con el motor, que fija opening_reversed_at en la fecha original de apertura. El caso final verifica exclusión retroactiva de la tarjeta y dos movimientos de la misma fecha por +1200 y -1200, con suma cero. No se modificaron los motores para corregir esos ensayos.

El segundo intento aprobó 16/16. Las guardas posteriores aprobaron 6/6 y preservaron toda la clausura de fuentes y directorio.

## Límites

El original imprimía siete rutas de reportes y las etiquetas PDF, Excel y CSV. No ejecutaba esas rutas ni exportaciones; esta suite tampoco acredita su interfaz o archivos exportados.

El helper de conciliación vigente de octubre 12 excluye cualquier baja por su fecha y no consulta reversed_at. No se afirma conciliación general después de revertir una baja. Las semillas auxiliares no acreditan los motores de bajas, ventas, deterioro, revaluación o capitalización. La numeración, Auth y GL heredados se conservan; el alcance de los reportes no agrega aceptación de esas operaciones.

Los snapshots excluyen secuencias identity y no constituyen una auditoría global de todas las relaciones. No se prueba concurrencia física, proveedor alojado ni aceptación fiscal. Este operador no hace DDL de producción ni crea usuarios de Auth reales.

## Evidencia privada

- Funcional final: nine-hour-fixed-asset-reports-functional-v2-kRs4da, recibo SHA-256 f36b254eeb8b96e546647ccfc19854258ec3ead86722050682311dafea4dda37 y TAP 1de2f18fd487fef4e66b8d567229af79b0ee938c71b4bbf15cef03ca4cb90122.
- Freeze del motor: nine-hour-fixed-asset-reports-engine-frozen-manifest-20261223-221038.json, SHA-256 867c3678b440ef989d1c72013c51434163a757c563d9f9a9efa42f98e9346ba8.
- Guardas: nine-hour-fixed-asset-reports-guards-author-1-20261223-221038.json, SHA-256 fb15a9729fcd62db0c71fa0a2e054896410911f762e7dd2f443661ec2ba66d21.
- Primer fallo: nine-hour-fixed-asset-reports-functional-eodpCJ, recibo SHA-256 da374fb0158bdfac4cd30d0f6587058ad5e9ec73132a1ba2f6aa5840dbc94544 y TAP 7216d46177eabfa6c73a0a5c9e9d0681c362819e27d3ad82af8c4a3e750df0e4.

Los PID propios 1324 y 18096 registraron cierre exitoso en los harness. La lease exclusiva quedó liberada; estos registros no describen otros procesos del equipo.
