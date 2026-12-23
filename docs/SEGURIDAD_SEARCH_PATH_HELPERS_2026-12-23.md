# Rutas fijas para seis funciones auxiliares

Estado: migración aplicada una sola vez en Supabase el 23 de diciembre de 2026, versión real 20261223081059. No reaplicar. Se verificó el cambio exclusivo de las seis configuraciones mediante 43 comprobaciones sobre los catálogos seleccionados.

La revisión actual del catálogo encontró seis funciones de `public` sin `search_path` fijo. Todas son `SECURITY INVOKER`, pertenecen a `postgres` y no pertenecen a extensiones. No se demostró una escalada de permisos ni una fuga de datos productivos. La advertencia señala que su resolución de nombres depende de la sesión que las llama.

| Firma | Uso conservado |
| --- | --- |
| `app_session_id()` | Identificador de sesión de `auth.jwt()`, con alternativa `sub` |
| `audit_request_ip()` | Interpretación defensiva de cabeceras IP |
| `audit_primary_key(regclass,jsonb)` | Clave primaria ordenada a partir del catálogo y del JSON recibido |
| `reject_audit_mutation()` | Rechazo de modificación de bitácoras |
| `reject_audit_truncate()` | Rechazo de `TRUNCATE` |
| `scheduled_report_cutoff(text,timestamp with time zone)` | Fecha de corte con zona de Costa Rica |

La migración `20261223081059_secure_invoker_helper_search_paths.sql`, creada inicialmente con Supabase CLI oficial 3.1.0 y alineada después con el registro real, contiene seis `ALTER FUNCTION ... SET search_path=pg_catalog,pg_temp` en un único bloque atómico. Conserva los cuerpos, OIDs, propietarios, permisos, modalidad `SECURITY INVOKER`, dependencias y enlaces de triggers. No modifica tablas ni datos.

`pg_catalog` resuelve los nombres no calificados presentes en estos cuerpos; `pg_temp` explícito al final impide que tablas temporales con nombres del catálogo lo precedan. `auth.jwt()` ya está calificada. Ninguna de las seis necesita `public` en su ruta. Supabase recomienda una ruta vacía con referencias calificadas; esta variante conserva los cuerpos actuales, incluido `audit_primary_key`, que usa `pg_index` y `pg_attribute` sin calificar. La documentación de PostgreSQL contempla esquemas confiables seguidos de `pg_temp` explícito al final.

Antes del primer cambio se comprueban las seis firmas y sus cuerpos revisados, propietario, lenguaje, modalidad de seguridad, argumentos, retorno, demás atributos y configuración nula. También se valida la ACL actual; `scheduled_report_cutoff` conserva acceso exclusivo de propietario y `service_role`. Un cambio inesperado hace abortar el bloque. La postcondición compara todos los atributos de `pg_proc` excepto `proconfig`, las dependencias y los triggers, y exige exactamente la ruta prevista. La repetición sobre una configuración ya modificada se rechaza para exigir una nueva revisión.

Las pruebas locales usan PGlite en memoria, las seis definiciones actuales y las definiciones actuales de `capture_row_audit`, `audit_field_is_sensitive` y `audit_redact_jsonb`. El formato JSON conserva las secuencias CRLF originales de los cuerpos al pasar por Git; no se cambió una huella de cuerpo para acomodar el fixture. Sólo los colaboradores de identidad y las tablas/filas son sintéticos; esta suite no verifica el registro real de sesiones de Auth.

La cobertura comprueba rutas temporales, claves compuestas y ausencia de clave, sesión y alternativa `sub`, IP válidas e inválidas, reglas de corte y valores nulos, rechazo de UPDATE/DELETE/TRUNCATE e integración de auditoría INSERT/UPDATE/DELETE con redacción de datos sensibles. Triggers DDL reales dentro de PGlite provocan alteraciones de ACL, dependencias y configuración para verificar que las postcondiciones reviertan todos los cambios del bloque. También se comparan los permisos y atributos de funciones, esquemas, relaciones, roles y políticas ajenos al ajuste.

Ejecutar en serie:

```powershell
node --test --test-concurrency=1 scripts/searchpath-security-sql.test.mjs scripts/searchpath-entrypoint-safety.test.mjs
```

El barrier reutilizado bloquea red, DNS, PostgreSQL externo, correo, navegador, subprocesos y lectura de archivos de entorno. Emplea un directorio de trabajo vacío y limpia el entorno antes de importar PGlite. Las seis pruebas de entrada rechazan argumentos de destinos, credenciales y aplicación antes de importar el fixture. El proceso hijo separa explícitamente las opciones de Node de los argumentos del script mediante `--`; la carga nativa de opciones de Node ocurre antes de ejecutar JavaScript.

El inventario productivo registró 264 enlaces de triggers y nueve callers literales distintos, todos con ruta fija; no se invocaron esos triggers ni funciones en producción. Una búsqueda literal no certifica clientes externos ni SQL dinámico. La comparación posterior conservó cuerpos, ACL, dependencias, triggers y los demás metadatos seleccionados. Los asesores de seguridad, rendimiento y salud completaron sus comprobaciones; las seis advertencias de rutas mutables desaparecieron. Esto no equivale a una captura universal de todo el catálogo ni a aceptación con cargas reales.

El mismo lote retira el modo conectado histórico de `scripts/actor-audit-tests.mjs` y lo sustituye por un manifiesto fijo, con guardas CLI. Esa entrada original no se ejecutó y no se reaplicó su migración antigua. Su alcance se documenta por separado.

Referencias consultadas el 23 de diciembre de 2026: [asesor de rutas mutables](https://supabase.com/docs/guides/observability/advisors?lint=0011_function_search_path_mutable), [funciones de Supabase](https://supabase.com/docs/guides/database/functions), [rutas seguras en PostgreSQL 17](https://www.postgresql.org/docs/17/sql-createfunction.html), [ALTER FUNCTION](https://www.postgresql.org/docs/17/sql-alterfunction.html).
