# P176 · Flujo ordinario de activos fijos en pruebas aisladas

Validación del 24 de diciembre de 2026 en el clon de autor security-nine-hour-work-20261223-221038, base a47a7e59758fd37e18ca9e5c846adfb07f2de281. El operador anterior leía configuración y usuarios mediante una conexión PostgreSQL. Se sustituyó por una suite PGlite sin argumentos, con identidad, sesión, dispositivo, rol y empresa nativos, RPC públicas protegidas, numeración y contabilidad reales del código versionado.

El resultado observado es **20 pruebas SQL y 6 guardas, 26 casos únicos**, con cero fallos, omisiones, cancelaciones o pendientes TAP. Las guardas lanzaron 28 hijos explícitos; los dos modos positivos repiten los mismos 20 escenarios, por lo que sus 40 ejecuciones no agregan casos únicos. El hijo implícito del ejecutor Node no se cuenta como invocación explícita adicional.

La ejecución directa terminó con PID 15392 cerrado a las 08:06:39 UTC; las guardas con PID 20532 cerrado a las 08:12:19 UTC. Ambos recibos acreditan salida 0, stderr vacío, credenciales y destinos sintéticos sin exponer, CWD ajeno intacto y limpieza de su archivo .env artificial. Se ejecutó un solo runtime pesado a la vez bajo el turno exclusivo coordinado por el proceso principal.

## Composición y cobertura

La fixture importa sin editar la composición de categorías congelada con SHA canónica 17b0ccc7c8549ed3c0a753c32ea4bcce9a20c360a92aef2f42e7eb6dfb8db458 y, a través de ella, Opening y AUTO. La nueva capa sólo aporta llamadas y consultas de prueba: no instala SQL adicional ni cambia motores, ACL, cuerpos, triggers o datos históricos. Las semillas de configuración contable heredadas se limitan a sus respectivas pruebas; no acreditan la API de creación de cuentas.

Cada categoría y activo ordinario utilizado por el flujo se crea mediante save_asset_category y save_fixed_asset reales. El activo propio tiene costo 1200, vida 12 meses, residual 0 y entrada en servicio el 01-10-2026; su depreciación mensual legítima es 100. Los casos comprueban:

- Opciones locales, número ACT generado realmente, maestro ordinario no asociado a apertura, presencia en el reporte básico y calendario inicial de 12 períodos proyectados.
- Vista previa y contabilización mensual de sólo el activo solicitado: una fila real de historial, un asiento y transacción enlazados, dos líneas y dos impactos GL propios, débito y crédito 100, período 10, fecha 31-10-2026 y libro primario 1.
- Repetición del mismo período sin nueva historia, asiento, GL ni consumo de la secuencia transaccional; detalle con un período contabilizado y 11 proyectados hasta valor en libros 0.
- Rechazo atómico de entradas inválidas, moneda o empresa forjada, categoría o ubicación no disponible, selección vacía/repetida/no disponible y períodos cerrados, GL cerrados, inactivos o inexistentes. Los activos inactivos y No Depreciables no generan movimientos periódicos.
- Conservación de los valores de activos con historia mediante el escritor público y el trigger vigente; edición descriptiva y de catálogo genérico permitida; eliminación por la API sólo de un maestro propio sin uso. La eliminación directa del historial contable como cliente queda denegada.

Los permisos mantienen el rol seleccionado: inspección de sólo lectura sin escritura, contabilización operativa con crear sin permiso de mantenimiento de secuencias, y opciones compartidas con la disyunción OR vigente de ocho permisos de vista. La empresa 2 autorizada puede seleccionarse; no permite operar sobre el activo propio de empresa 1. Sesión, dispositivo, usuario, membresía y rol revocados, anonimato, service_role, delegados privados y numeradores crudos quedan rechazados según el contrato real.

La prueba de fallo tardío instala temporalmente un trigger de prueba sólo para el memo y las cuentas del nuevo asiento propio. Exige haber alcanzado el GL real y la secuencia real antes de elevar P1788 dentro de sync_journal_gl_impacts; una fase incorrecta elevaría P1789 y haría fallar la prueba. Conserva los triggers vigentes y los contextos auténticos. Comprueba rollback de las 29 relaciones elegidas y contextos de capacidad vacíos; retira únicamente su trigger y función temporales y contabiliza con éxito el mismo activo. No elimina historia para fabricar una repetición.

## Semántica de moneda y primer resultado preservado

El primer ensayo observó 20 pruebas: 10 correctas y 10 fallidas en una aserción común de metadatos. La aserción esperaba original_currency_id=1 en cada impacto. La composición realmente cargada sigue createDatabase('opening') → setupOpeningFixedAssetOperator → setupOpeningBalanceSecurity y el loader de funciones de proveedor hasta el corte 20261030235959.sql. Su núcleo sync_journal_gl_impacts corresponde a 20260911124500_prevent_withholding_double_posting.sql:11-12: inserta diez columnas con los importes, empresa, período, libro y fecha, omitiendo original_currency_id. La fuente posterior 20261218154453_sales_credit_vat_account.sql:17-18 corrobora esa omisión genérica y sólo completa la columna en una rama específica de cobros históricos, pero esa definición posterior NO se carga en esta fixture. Por tanto, esta suite no acredita un espejo fiscal completo de diciembre. El DDL de gl_impact la declara nullable y sin valor por defecto. El escritor de depreciación Oct12 genera un asiento local con tasa 1.

Se corrigió únicamente ese oráculo: ahora exige **original_currency_id almacenado NULL**, moneda 1 en la cabecera y en su transacción realmente enlazada, y moneda efectiva 1 obtenida por esa cabecera. También conserva débitos y créditos locales 100, FX 100, libro 1, empresa 1, fecha, período, cuentas y balance. El TAP final imprime una sola pareja de impactos sintéticos con estos campos. No se cambió el motor ni se rellenó la columna; no se acredita una clave foránea inferida desde esa moneda efectiva ni un flujo de moneda extranjera.

El recibo, TAP, fuente y precheck del ensayo inicial permanecen en .local-tools/nine-hour-fixed-assets-workflow-functional-FX8y71/. Su recibo SHA256 es 5156982c0c5f6e338f35e0ddc20ca83fc2110bd8dacb74e21bf79a319de2bd59 y el TAP fc3dfe8d3781c7f375ef2f585776ae46e631e985062604837cff8814e3ab8c02. Los 10 fallos no se presentan como aprobación.

## Guardas, huellas y límites

La ejecución directa verificó 401 archivos de fuentes y dependencias antes y después. Las guardas verificaron 402, al añadir su propia fuente. Ambos conjuntos conservan los 311 nombres de migraciones históricas leídos dinámicamente hasta 20261030235959.sql y la misma huella de esa lista. Las 29 relaciones seleccionadas incluyen maestro, categorías, configuración, historial, asiento, líneas, GL, transacción, secuencia lógica y contextos; no son una réplica de todas las restricciones de producción ni incluyen los contadores de identidad PostgreSQL.

Los argumentos de destino, aplicación, conexión, credenciales o archivo de entorno se rechazan antes de importar la fixture. Las guardas ejercitan el operador directo y mediante --test con canarios sintéticos; prohíben pg, lecturas de credenciales o .env, red, procesos, workers, correo y navegadores. Las barreras siguen siendo fatales aunque una prueba capture la excepción. La única excepción de importación de child_process es el runtime aislado inalterado que lo usa para instalar su propia barrera; no habilita procesos del operador.

Fuentes públicas de este ajuste:

- [Operador aislado](../scripts/test-fixed-assets-workflow.mjs).
- [Composición de prueba](../scripts/fixtures/setup-fixed-assets-workflow-isolated.mjs).
- [Guardas del punto de entrada](../scripts/fixed-assets-workflow-entrypoint-safety.test.mjs).

En la raíz principal, las evidencias privadas congeladas son .local-tools/nine-hour-fixed-assets-workflow-engine-frozen-manifest-20261223-221038.json y .local-tools/nine-hour-fixed-assets-workflow-guards-author-1-20261223-221038.json. El manifiesto vincula 20 padres SQL y sus 401 huellas; el segundo recibo vincula 6 padres y sus 402 huellas, procesos propios cerrados y TAP final. No se ejecutó el archivo conectado original, conservado por separado con SHA256 fe1dc01990d0072da2c0ca7425471754520fb274e7db29883199dbc53c57eef56.

Para verificar sintaxis, aplicar node --check a cada uno de los tres archivos .mjs anteriores. Para reproducir los 26 casos únicos, ejecutar el operador y luego su guarda en un entorno local con el preloader aislado y turno de recursos; el harness privado congelado conserva los parámetros exactos, timeout de 240 segundos, CWD ajeno y política de variables permitidas. Este Markdown no es una entrada Node y no se somete a node --check.

El reporte aquí comprobado es el maestro básico heredado: no acredita el enriquecimiento de noviembre 19, los ocho arreglos analíticos del paquete de reportes ni exportación de UI/PDF/Excel/CSV. Tampoco acredita capitalizaciones, cierre de corte por baja, reversión de bajas, valoraciones, monedas extranjeras, concurrencia física o aceptación fiscal/alojada. Las semillas y datos son sintéticos locales; no hubo conexiones, usuarios Auth, DDL ni escrituras contables en producción. La integración y validación del futuro paquete con versiones de migración alineadas requieren sus propias huellas y comprobaciones; esta evidencia corresponde al clon de autor indicado.
