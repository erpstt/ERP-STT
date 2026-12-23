# P176: calendario y configuración de estados de cuenta aislados

`scripts/test-statement-schedule-db.mjs` comprueba calendario y settings con una
base PostgreSQL WebAssembly en memoria y datos sintéticos. Rechaza argumentos
antes de cargar la fixture/PGlite y no lee `.env` ni abre PostgreSQL externo.

El original ya utilizaba BEGIN/ROLLBACK y revertía la configuración de prueba
con savepoint antes del COMMIT. Su opción `--apply` sólo podía conservar el DDL
condicional ejecutado antes; no se afirma que confirmara los settings de prueba.
Seleccionaba una sesión existente del entorno y usaba TLS sin verificar. No se
ejecutó ese original para preparar el ajuste.

## Alcance y composición

La fixture usa una sola base y la frontera real de Auth/sesión/dispositivo del
repositorio. No utiliza la identidad simplificada de fixtures contables como
oráculo de acceso. Instala las definiciones reales de calendario y configuración,
el control exterior de settings de noviembre y los parches de contacto/defaults
de diciembre. Se contrastan marcadores de fuente y se conservan OID, propietario,
ACL, configuración y volatilidad donde los parches deben preservarlos.

No se instalan ni sustituyen por stubs las funciones de cola, informes, snapshot,
envío, worker ni backfills: no forman parte del contrato evaluado aquí.

Los 12 casos funcionales incluyen los seis ejemplos de calendario originales y
seis grupos adicionales de configuración y acceso:

- Instante anterior a la hora y desde la hora configurada; el calendario usa
  un umbral `>=`, no una igualdad limitada a un minuto.
- Día equivocado, día 31 en meses cortos y febrero bisiesto.
- Guardar y recuperar día/hora, defaults y rollback de cambios sintéticos.
- Restricciones nativas de día/hora/minuto y rechazo sin datos parciales.
- DTO y contacto/defaults actuales, con configuración separada por empresa.
- Permiso exterior y exigencia administrativa interior, con contextos reales
  de rol activo, sesión Auth, dispositivo y empresa.
- Metadatos y permisos de las funciones y tablas instaladas en esta fixture.

## Guardas y ejecución

La guarda tiene seis casos y 28 invocaciones explícitas a Node. Comprueba el
rechazo temprano, CWD ajeno con `.env` sintético y canarios, y bloqueos persistentes
de PG, red, correo, procesos, workers y navegador. Sus dos modos repiten sólo
los 12 casos; esas repeticiones no se suman como casos únicos. El hijo propio del
runner se distingue de la actividad del operador. Los controles compartidos
permanecen sin cambios.

```powershell
node --test --test-reporter=tap --test-concurrency=1 scripts/test-statement-schedule-db.mjs scripts/statement-schedule-entrypoint-safety.test.mjs
```

El CI incorpora ambas entradas sin reducir controles anteriores. Los resultados
y su estado de publicación quedan en la memoria local `CODEX.MD`.

## Límites

El ajuste no acredita generación o envío automático de estados de cuenta,
corrección de un reporte financiero, entrega SMTP ni ejecución del worker. No
certifica concurrencia nativa, aceptación del proveedor Auth o todo el acceso
productivo. No cambia SQL, servicios, bibliotecas, dependencias ni fixtures
compartidas. Los demás operadores y puntos del plan permanecen pendientes.
