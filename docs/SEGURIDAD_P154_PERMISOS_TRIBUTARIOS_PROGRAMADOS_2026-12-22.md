# P154: permisos tributarios y reportes programados

Estado: aplicado y verificado en Supabase; publicación y CI final en seguimiento.

El ajuste añade la matriz vigente de permisos por acción dentro de cuatro funciones de usuario. Las guardas Node/UI existentes continúan vigentes; el acceso directo a RPC también debe exigir autorización.

| Función | Permisos exigidos |
|---|---|
| `scheduled_report_manage(text,jsonb)` | Ver; crear para nuevas programaciones, editar para guardar existentes o activar/desactivar, eliminar para borrar. |
| `tax_obligation_catalog_manage(text,jsonb)` | Ver obligaciones y la acción exacta; guardar plantillas requiere editar. `calendar-options` usa ver calendario tributario. |
| `tax_calendar_manage(text,jsonb)` | Ver; crear o editar según la fila encontrada bajo el bloqueo existente; eliminar para borrar. Marcar notificaciones leídas conserva su alcance propio. |
| `tax_calendar_document(uuid)` | Ver calendario, además de la autorización de empresa existente. |

La creación de un evento puede recibir un UUID reservado antes de subir su archivo. Su presencia no implica edición: la comprobación exacta se realiza después del `SELECT FOR UPDATE` original y antes de escribir. Se conserva la presentación de obligaciones con permiso operativo de archivo y se siguen bloqueando cambios estructurales sin permiso de gestión.

El calendario conserva su acceso a las empresas y países asignados al usuario; los reportes programados conservan su alcance de empresa activa. No se asignan permisos nuevos ni se cambia la matriz de roles. Cada operación exige ver además de crear, editar o eliminar cuando corresponde.

Se conserva íntegramente el código de negocio de las cuatro funciones, salvo la inserción precisa del permiso de creación/edición del calendario. La programación incorpora el cuerpo vigente desde noviembre para conservar `reportOptions.presentationCurrency` LOCAL/USD. Las precondiciones comprueban cuerpos, parámetros, propietario, atributos, configuración y ACL revisados; una diferencia detiene la migración. Se conservan OID, valores predeterminados, volatilidad, coste y demás atributos. El `search_path` se limita explícitamente a `pg_catalog, public, pg_temp`.

Las cuatro funciones de usuario quedan ejecutables por `authenticated` y su propietario. Los procesos automáticos conservan sus funciones y ACL separadas; no se alteran tablas, políticas RLS, secuencias, valores por defecto globales, Storage, correo ni registros de negocio.

Validación local: 26/26 casos SQL y 71/71 pruebas dirigidas de SQL/API/UI/adjuntos, sin fallos ni omisiones; build Vue/TypeScript correcto. Se conservaron los 22 casos originales y se añadieron cuatro para LOCAL/USD, validación sin escrituras y deriva de atributos/ACL. Estos resultados corresponden a los mismos archivos sellados en el candidato `eedefa7cf8efe6b32d2229bccbb077387e3e4f53`. CI conserva sus 288 archivos anteriores y añade esta suite SQL, para un total de 289; las auditorías de ambos lockfiles y el escáner se mantienen. Las pruebas en memoria no certifican concurrencia multisesión ni aceptación con actores reales.

Aplicado una sola vez mediante el canal oficial: versión `20261223042409`, archivo `20261223042409_secure_tax_calendar_and_scheduled_report_access.sql`. SQL idéntico al candidato revisado (10.509 bytes, SHA256 `22f861e36d08317f3593717220c8c7a796d2db51a8d2dc9f31857eede4d6afee`). La verificación posterior aprobó 15 invariantes de catálogo y los cuatro cuerpos exactos probados, con 26 capturas PRE/POST: solo cambiaron esos cuerpos, su search_path previsto y sus ACL de ejecución. Los helpers/procesos automáticos, tablas, políticas, secuencias y defaults permanecen intactos. No se consultaron ni modificaron filas de negocio ni se ejecutaron pruebas con usuarios, documentos o correo reales.

Referencias: [funciones de base de datos](https://supabase.com/docs/guides/database/functions) y [protección de la Data API](https://supabase.com/docs/guides/api/securing-your-api). P91 permanece aplicado; C02, Turnstile y los demás pendientes están fuera de este ajuste.
