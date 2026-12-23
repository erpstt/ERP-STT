# P154: permisos tributarios y reportes programados

Estado: candidato en validación; todavía no aplicado ni publicado.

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

La validación usa PostgreSQL en memoria con datos sintéticos, los cuerpos actuales y los límites reales de sesión, dispositivo y rol. Mantiene los casos previos y añade conservación LOCAL/USD, rechazo de opciones inválidas sin escrituras y rechazo de cambios de metadatos. CI conserva sus 288 archivos y añade una suite SQL, para un total de 289; las auditorías de ambos lockfiles y el escáner de fuente se mantienen.

La aplicación productiva utiliza una única migración por el canal oficial, con capturas de catálogo antes/después. Su nombre local se alinea con la versión realmente registrada. No se ejecutan pruebas con usuarios, documentos, correo ni filas financieras reales. Las pruebas en memoria no certifican concurrencia multisesión ni aceptación con actores reales.

Referencias: [funciones de base de datos](https://supabase.com/docs/guides/database/functions) y [protección de la Data API](https://supabase.com/docs/guides/api/securing-your-api). P91 permanece aplicado; C02, Turnstile y los demás pendientes están fuera de este ajuste.
