# Quinta ola de operadores heredados

Se retiran los modos conectados de cinco entradas antiguas: income-statement-matrix-tests, journal-type-tests, payment-request-supports-tests, record-actor-audit-tests y sales-withholding-tests. Las cinco cargaban entorno y abrían PostgreSQL con verificación TLS desactivada; reaplicaban SQL histórico antes de probar sus supuestos y podían confirmar con --apply. Algunas tomaban sesiones, solicitudes o documentos reales como fixtures. No se ejecutaron esas entradas originales.

Ahora cada entrada sólo devuelve un manifiesto de sus migraciones fijas: nombre, bytes y SHA256. La matriz de resultados lista sus dos archivos; las demás listan uno. No cargan entorno, clientes PG ni conexiones; --apply siempre se rechaza, incluso mezclado con ayuda. Tampoco admiten destinos, credenciales, modos live/local/test ni archivos alternativos. Las migraciones antiguas no se modifican ni se reaplican; aplicar cambios corresponde al flujo revisado con historial.

El guard compartido pasa de cuatro a nueve entradas y verifica 216 ejecuciones CLI, incluidas ayuda desde otro directorio, manifiestos exactos, rechazo de aplicación, destinos y sustitución de archivos. La barrera bloquea entorno, PG y red. No se amplían sus garantías a subprocessos. Este retiro conserva los motores y las pruebas aisladas actuales del producto; no se afirma que los manifiestos reproduzcan todas las antiguas comprobaciones contra datos reales.

Persisten otras entradas conectadas del inventario. Sus capacidades estáticas no equivalen por sí solas a vulnerabilidades demostradas. No se ejecuta node --test global ni se usan filas de negocio/Auth, sesiones, documentos o correo reales para validar este lote.
