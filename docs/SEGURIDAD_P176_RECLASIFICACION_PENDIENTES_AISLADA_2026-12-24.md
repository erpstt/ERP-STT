# P176: reclasificación de pendientes en una base aislada

Fecha: 24 de diciembre de 2026. Estado: pruebas locales aprobadas; publicación, CI y aplicación a producción se verifican por separado en CODEX.MD.

El operador original conectaba directamente con PostgreSQL y podía usar sesiones y datos existentes. Su punto de entrada ahora rechaza argumentos de conexión y ejecuta únicamente un escenario sintético en PGlite, con identidad y permisos nativos, control de entradas y bloqueo de E/S remota. No carga archivos de entorno ni acepta una base remota.

## Corrección contable comprobada

Las pruebas revelaron un defecto real en pending_invoice_private.check_journal(bigint): al validar la reclasificación anual comparaba el mayor en moneda local con la cabecera expresada en moneda original. Un origen de 500 a tasa 520 genera una cabecera anual de 1000 y un mayor local de 520000; ambos son correctos y deben conciliar contra sus snapshots respectivos.

La migración 20261224053731_guard_pending_reclassification_currency_snapshots.sql fue creada con Supabase CLI 3.1.0. Su SHA256 canónico es 7cfc11e2ed2aa70596c5b2d02a71e29216dc0de78038c69ef53629168a9f9ea0. La función usa dos veces el local_amount y foreign_amount congelados del ítem anual; no recalcula un residual local a partir de la tasa. Se mantienen las tolerancias local 0.005 y original 0.000001, y la ruta de reversiones sigue usando sus propios snapshots.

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

La entrega contiene siete rutas: operador, fixture, guarda, suite adicional, migración nueva, este documento y lista explícita de CI. Se conservan todas las entradas y controles anteriores de CI. Publicar el archivo SQL no aplica la migración a Supabase. Tras revisión, escaneo limpio, CI y despliegue verificados se vuelve a comprobar la función alojada y se aplica una sola migración mediante el complemento Supabase; luego se cotejan cuerpo, OID, propietario, atributos y permisos. No se repiten migraciones históricas.

El nombre inicial lo generó la CLI oficial. Si la herramienta de aplicación devuelve una versión distinta, el repositorio debe reconciliar ese nombre mediante una entrega separada que conserve exactamente los mismos bytes SQL y actualice sus referencias, sin volver a ejecutar DDL. El historial y las pruebas de cada fase se registran en CODEX.MD.

## Ejecución aislada explícita

```sh
node --test --test-concurrency=1 scripts/test-pending-invoice-reclassification-db.mjs scripts/pending-annual-currency-postcondition.test.mjs scripts/pending-invoice-reclassification-entrypoint-safety.test.mjs
```

No ejecutar el operador original archivado ni usar descubrimiento global de pruebas para esta validación.
