# Corrección de impactos duplicados en reversiones manuales

La implementación heredada copiaba las líneas invertidas del diario y después
copiaba sus impactos guardados del Mayor. El trigger activo de líneas también
proyectaba el diario, produciendo dos conjuntos de impactos.

La migración conserva el registro invertido del Mayor de origen como autoridad
monetaria, con sus libros y unidades originales. Durante esta operación se
aplaza el sincronizador de líneas mediante su mecanismo interno existente.
El valor anterior de ese mecanismo se restaura tanto al completar como al fallar.
Se conservan la identidad, propietario y permisos de la función y todas las
validaciones del punto de entrada público. No se deshabilitan triggers globales.

La prueba compuesta usa el creador y reversor publicados y el trigger real de
producción. Reproduce la duplicación antes del cambio y comprueba la igualdad
exacta con un único conjunto invertido después, incluyendo tasa distinta de uno,
líneas iguales legítimas, repetición bloqueada y aplazamiento anidado.

## Reparación autorizada de REV-ASI_NOM-00000020-ECU-TTE

El script `scripts/repairs/repair-duplicate-payroll-reversal.sql` identifica el
documento por su número y empresa, bloquea ambos diarios y sus impactos, y prueba
la existencia de dos conjuntos completos. Uno pertenecía a noviembre y otro al
período de creación en diciembre, aunque ambos tenían fecha contable 30/11/2026.
Se conserva el conjunto del período original de noviembre y se retira solamente
el conjunto duplicado de diciembre. No se eliminan diarios ni líneas.

La prueba compara multiplicidades, sin DISTINCT: las dos líneas legítimas de
19,47 en la cuenta 511007 se conservan. Cualquier cambio de identidad, importes,
períodos, referencias a activos o multiplicidades cancela la reparación.
El respaldo completo anterior, los identificadores retirados y el resultado
posterior se guardan en `journal_entry_private.reversal_gl_repairs`, sin acceso
directo de usuarios. La reparación es transaccional e idempotente.

Resultado verificado el 11/12/2026:

| Control | Antes | Después |
|---|---:|---:|
| Impactos de la reversión | 20 | 10 |
| Débitos de la reversión, USD | 9 168,36 | 4 584,18 |
| Créditos de la reversión, USD | 9 168,36 | 4 584,18 |
| Débito de reversión en 223001, USD | 7 053,16 | 3 526,58 |
| Saldo acreedor de 223001 al 30/11/2026, USD | 49 401,71 | 52 928,29 |

El original más su reversión dejan neto cero en cada cuenta. El cambio de saldo
de 223001 corresponde al retiro del débito duplicado, sin modificar sus créditos.
