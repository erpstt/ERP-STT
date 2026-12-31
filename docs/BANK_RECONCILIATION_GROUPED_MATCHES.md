# Conciliación manual con varios movimientos

La vista de movimientos pendientes admite uno o varios movimientos del ERP y
del extracto. El resumen conserva la selección al cambiar de página y muestra
cantidades, importes, referencias y diferencia. El botón se habilita cuando hay
al menos un movimiento por lado y los totales coinciden dentro de medio centavo.
Cada operación admite hasta 100 movimientos de cada lado, de una misma cuenta
y un mismo extracto bancario. No se cambian importes ni se generan asientos.

Ejemplo: una salida ERP de 132.756,35 se puede conciliar con dos salidas del
extracto de 4.067,04 y 128.689,31. La selección se envía en una sola operación.

Los miembros conservan su identidad y su unicidad en
`bank_reconciliation_match`; `match_group_id` identifica un grupo. Los campos
de origen que exceden el número de movimientos del otro lado son nulos. Una
restricción diferida verifica que el grupo quede completo y cuadrado al final
de la transacción. Los punteos anteriores permanecen como pares individuales.

Todos los miembros muestran el mismo número de punteo. Deshacer desde cualquiera
de ellos libera el grupo entero. El deshacer masivo del extracto cuenta cada
grupo una sola vez e incluye todos sus miembros en la huella de revisión.

Se conservan permisos, subsidiaria activa, acceso a la cuenta, auditoría y
protecciones de períodos cerrados. Los movimientos deben continuar pendientes,
pertenecer a la cuenta y fecha seleccionadas y no tener otros vínculos de
conciliación. El servidor valida nuevamente los totales bajo bloqueo de cuenta.

Validación local: compilación TypeScript, 17 casos SQL aislados con los motores
reales de permisos y auditoría, 5 casos de API y 4 casos de navegador. También
se verificaron las regresiones de punteo individual, deshacer masivo, comisiones,
selección entre páginas y conciliación clásica/cuadrática. Las pruebas utilizan
datos sintéticos; la comprobación del ejemplo productivo fue de solo lectura.
