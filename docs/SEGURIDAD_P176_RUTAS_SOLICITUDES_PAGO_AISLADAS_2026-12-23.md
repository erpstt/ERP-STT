# P176: complemento aislado de rutas de solicitudes de pago

`scripts/test-payment-request-approval-routing.mjs` usa datos sintéticos y los
motores SQL vigentes en PostgreSQL WebAssembly en memoria. El original abría PG
con TLS sin verificar, cargaba `.env` y leía una solicitud existente antes de
BEGIN para imprimirla al terminar. No se ejecutó ese original; la nueva entrada
elimina ese sondeo y no contiene su identificador ni datos reales.

El complemento construye una sola vez la fixture UP congelada. Importa la
fixture, no su entrada de pruebas: los 22 casos de UP permanecen en su suite y
no se vuelven a contar como casos nuevos. No modifica las fuentes UP ni añade
funciones falsas de routing, auditoría, colas o contabilidad.

## Nueve casos nuevos

- Un UP inactivo usa el fallback sólo para solicitudes nuevas, sin reescribir
  las instancias anteriores.
- Las mezclas Cliente/UP con centros internos conservan la ruta anterior de UP,
  sin añadir Finanzas indiscriminadamente ni exigir su configuración en esa rama.
- La naturaleza tributaria domina las mezclas y conserva
  Supervisor Tributario→Finanzas→Administrativo.
- Una persona con Finanzas y aprobación administrativa debe tomar dos decisiones;
  con las tres responsabilidades tributarias debe tomar tres decisiones.
- Los encabezados, niveles, decisiones y avisos avanzan por etapa; al finalizar
  no quedan aprobador asignado ni nivel actual pendientes.
- Configuraciones inactivas o de otra empresa rechazan atómicamente con los
  códigos actuales PRF01, PRA01 o PRT01. Se comprueba además el permiso de consulta
  que los oráculos de Finanzas y Administrativo exigen; no se inventa ese requisito
  adicional para Supervisor Tributario cuando el resolver sólo exige actividad y
  pertenencia a la empresa.
- Las solicitudes mixtas conservan los límites de propietario, rol activo,
  dispositivo, sesión Auth registrada y empresa.

Las decisiones y rechazos observados comparan once tablas financieras reales
con snapshots estables. No se presentan como aceptación de ejecución de pagos
reales, contabilidad completa, SMTP o concurrencia física de workers.

Las expectativas antiguas de un único nivel o de colapsar responsabilidades
porque coinciden sus personas no se conservan. La matriz de cobertura de trabajo
documenta qué contratos ya acredita UP22 y cuáles añade este complemento.

## Guardas y ejecución

Las seis guardas comprueban argumentos rechazados antes de importar fixtures o
PGlite, CWD ajeno con `.env` sintético y canarios, y bloqueos persistentes de PG,
red, correo, procesos, workers y navegador. Las 28 invocaciones explícitas a Node
se cuentan aparte. Las repeticiones directa y mediante el runner ejecutan sólo
los nueve casos complementarios; tampoco se suman como casos nuevos. El hijo
propio del runner se distingue de la actividad del operador.

```powershell
node --test --test-reporter=tap --test-concurrency=1 scripts/test-payment-request-approval-routing.mjs scripts/payment-request-approval-routing-entrypoint-safety.test.mjs
```

El CI agrega esas dos rutas preservando las entradas y los controles anteriores.
Resultados y progreso quedan en `CODEX.MD` local. No cambian servicios, SQL,
bibliotecas, dependencias ni fixtures compartidas. Las pruebas no certifican
aceptación del proveedor Auth, todas las rutas financieras ni todos los permisos
de producción; el resto del plan P176 continúa abierto.
