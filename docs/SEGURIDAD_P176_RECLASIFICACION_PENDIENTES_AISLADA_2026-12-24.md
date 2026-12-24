# P176: reclasificación de pendientes en una base aislada

Fecha: 24 de diciembre de 2026. Estado: corrección aplicada y cotejada en Supabase; esta entrega alinea el nombre del archivo y sus referencias. La validación de cada entrega se registra por separado en CODEX.MD.

El operador original conectaba directamente con PostgreSQL y podía usar sesiones y datos existentes. Su punto de entrada ahora rechaza argumentos de conexión y ejecuta únicamente un escenario sintético en PGlite, con identidad y permisos nativos, control de entradas y bloqueo de E/S remota. No carga archivos de entorno ni acepta una base remota.

## Corrección contable comprobada

Las pruebas revelaron un defecto real en pending_invoice_private.check_journal(bigint): al validar la reclasificación anual comparaba el mayor en moneda local con la cabecera expresada en moneda original. Un origen de 500 a tasa 520 genera una cabecera anual de 1000 y un mayor local de 520000; ambos son correctos y deben conciliar contra sus snapshots respectivos.

La migración original 20261224053731_guard_pending_reclassification_currency_snapshots.sql fue creada con Supabase CLI 3.1.0. Su SHA256 canónico es 7cfc11e2ed2aa70596c5b2d02a71e29216dc0de78038c69ef53629168a9f9ea0. La función usa dos veces el local_amount y foreign_amount congelados del ítem anual; no recalcula un residual local a partir de la tasa. Se mantienen las tolerancias local 0.005 y original 0.000001, y la ruta de reversiones sigue usando sus propios snapshots.

El DO acepta sólo la fuente previa conocida (MD5 ce6eac1824fd34c7e2010c17e3ec1638) o la nueva (MD5 393fd7b9b3182cca2f71948673bcf79b), verifica SECURITY DEFINER, retorno void, search_path y ausencia de EXECUTE para anon, authenticated y service_role. Reutiliza la definición del servidor y cambia únicamente su cuerpo. Exige conservar OID, propietario, ACL y todos los atributos de pg_proc salvo prosrc; una repetición nueva→nueva no cambia metadatos. No agrega APIs, cambios de roles, tablas ni reparaciones de documentos.

## Validación local

- 42 casos del motor actual: reclasificación, reversiones parciales y finales, facturación real sintética, apertura, conciliación, permisos, identidad y aislamiento por empresa; éxito y rechazos atómicos.
- 8 regresiones adicionales: tres incompatibilidades del DO, cuatro descuadres introducidos después del cálculo real que llegan al validador final y una tasa histórica de diez decimales.
- 6 guardas del operador, 28 hijos explícitos y dos repeticiones de 42; 56 casos únicos y 84 repeticiones funcionales, sin sumar estas últimas como cobertura nueva.

Todos los ensayos finales finalizaron sin fallos ni omisiones. Los cuatro descuadres se rechazaron con SQLSTATE 55000 dentro de check_journal, no por un bloqueo anterior. La tasa 3.3333333333 quedó almacenada en cabecera, transacción e ítem; el mayor local fue 6666666.666600. Un caso separado conserva un residual anual local de 3283950.640160 aunque multiplicar la cabecera por la tasa produciría 3283950.648000: no se amplía la tolerancia para ocultar esa diferencia.

El directo de 42 conservó cinco pins directos; el cierre transitivo de 416 se congeló después. Las dos repeticiones positivas de las guardas sí verificaron 417 pins antes y después, incluida su guarda, y la lista de 311 SQL que leen los loaders. La suite adicional de 8 verificó 416 pins antes y después. Recibos, hashes y fallos previos se conservan en artefactos privados; no se presenta el cierre posterior como un pin previo del primer ensayo.

## Límites y despliegue

El esquema de prueba es parcial y los snapshots cubren 16 relaciones seleccionadas. Sólo la suite adicional completa dos tipos numeric(24,10) locales, tras comprobar casts exactos sin cambios en datos y huellas de funciones, triggers y ACL idénticas. No acredita concurrencia física, rollback de secuencias identity, PostgREST ni flujos de negocio, identidad o proveedores alojados.

Quedan fuera tres reparaciones históricas del 21 de octubre y un escenario que requeriría alterar unilateralmente una tolerancia histórica protegida. No se desactivaron triggers ni se fabricaron contextos internos para forzarlos. Los orígenes contables sintéticos sembrados como propietario no prueban el API público de creación de asientos.

La entrega inicial d852ab937fac3ec2063bbf2657c8cfbd4eddde57 contenía siete rutas y conservó todos los controles anteriores de CI. Tras revisión, escaneo limpio, CI y ERP verificados, se comprobó la función alojada y se aplicó una sola migración mediante Supabase. Se cotejaron después cuerpo, OID, propietario, atributos y permisos. Esta alineación cambia el nombre del mismo archivo, dos referencias y la lectura LF del SQL en una prueba, además de la documentación: no llama DDL ni repite migraciones históricas.

El nombre inicial fue generado por la CLI oficial. Supabase registró una versión distinta, 20261224071301; esta entrega reconcilia el archivo y sus referencias con ese registro conservando el mismo contenido versionado, sin volver a ejecutar DDL. El historial y las pruebas de cada fase se registran en CODEX.MD.

## Ejecución aislada explícita

```sh
node --test --test-concurrency=1 scripts/test-pending-invoice-reclassification-db.mjs scripts/pending-annual-currency-postcondition.test.mjs scripts/pending-invoice-reclassification-entrypoint-safety.test.mjs
```

No ejecutar el operador original archivado ni usar descubrimiento global de pruebas para esta validación.

## Alineación con la versión aplicada

Supabase registró la única aplicación como 20261224071301 el 24 de diciembre de 2026. El archivo actual es 20261224071301_guard_pending_reclassification_currency_snapshots.sql. La fuente completa de la función se cotejó con el SQL revisado y se conservaron OID, propietario, atributos y permisos. Este cambio renombra el mismo SQL, actualiza dos referencias y hace que la prueba ejecute los mismos bytes UTF8/LF que valida; no vuelve a aplicar DDL.

La procedencia CLI del nombre original se conserva arriba. El commit inicial d852ab937fac3ec2063bbf2657c8cfbd4eddde57 obtuvo CI 51528603286 SUCCESS y ERP 200 con siete recursos exactos; esa observación anterior al DDL no acredita negocio alojado. La verificación de esta entrega se registra por separado.

La revalidación terminó con 56/56 casos aprobados: 42 del motor, ocho regresiones y seis guardas, sin fallos ni omisiones. Acreditó 28 hijos y 84 repeticiones positivas, con cuatro procesos propios cerrados. No constituye cobertura única adicional.

Los bytes versionados LF del SQL son los mismos 9904 bytes aplicados (SHA256 7cfc11e2ed2aa70596c5b2d02a71e29216dc0de78038c69ef53629168a9f9ea0). El checkout Windows tiene 10099 bytes CRLF: se cotejaron su UTF8 y la equivalencia exacta al normalizar únicamente CRLF a LF. Los bytes del checkout también permanecieron idénticos antes y después del renombrado.

La lectura de la prueba adicional ahora comprueba el roundtrip UTF8 y ejecuta su texto LF, igual que el fixture y el Gitblob aplicado; conserva el mismo SHA256, los mismos MD5 y todos los mensajes/tolerancias esperados. El controlador local crea sus archivos canarios antes de lanzar las guardas; las barreras de E/S de sus procesos hijos se mantienen.
