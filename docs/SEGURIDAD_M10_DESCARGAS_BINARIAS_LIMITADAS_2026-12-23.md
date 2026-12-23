# M-10: límites durante la descarga de respaldos y comprobantes

Los servicios de calendario tributario y Facturaencr leían respuestas completas
con `arrayBuffer()` y comprobaban su tamaño después. Una cabecera ausente o menor
que el cuerpo permitía leer hasta EOF antes del rechazo. La reproducción aislada
del calendario consumió ocho MiB aunque su límite era de cinco. Algunos rechazos
por cabecera tampoco cancelaban el cuerpo.

## Lectura acotada y cancelación

El módulo compartido `src/shared/bounded-binary-response.ts` cuenta bytes antes
de copiar cada chunk. Al superar el límite cancela y termina la lectura, sin
copiar el chunk excedente ni recorrer el resto del cuerpo hasta EOF. Mantiene un
buffer con capacidad máxima igual al límite; el crecimiento y el transporte
pueden mantener otras asignaciones temporales. La memoria propia es O(límite),
sin prometer un máximo global de memoria o impedir que el transporte entregue
un chunk grande previamente asignado.

Content-Length permite un rechazo anticipado con cancelación. Cuando falta o
declara menos, el conteo efectivo conserva el límite. La cancelación es best
effort, con rechazos manejados y sin esperarla indefinidamente. El lector elimina
listeners e intenta liberar el lock sin retrasar el rechazo; comparte la señal del fetch para cortar lecturas
pendientes. Los errores de proveedor se traducen a mensajes constantes.

## Contratos conservados

- Calendario tributario: cinco MiB y 30 segundos; acceso, metadatos, compañía,
  ruta, nombre, MIME y magic bytes conservan su orden y validaciones.
- Facturaencr: quince MiB y 15 segundos; contexto autorizado, restricciones del
  proveedor, redirect:error y MIME se conservan para PDF, XML y XML de respuesta.
- La referencia XML opcional conserva su fallback cuando el original no está
  disponible. Los bytes admitidos y los contratos de descarga y fallback cubiertos
  por las regresiones se preservan.

Los rechazos HTTP, de formato o tamaño cancelan los cuerpos pertinentes. No se
requiere una cabecera de longitud confiable para aplicar el límite.

## Verificación

```powershell
npm run build
node --test --test-reporter=tap --test-concurrency=1 scripts/tax-calendar-attachment-size-stream.test.mjs scripts/facturaencr-download-size-stream.test.mjs
```

Las suites usan los servicios reales compilados y respuestas sintéticas. Cubren
fronteras, headers ausentes o falsos, chunks grandes y fragmentados, omisión de
la cola tras el primer exceso, abortos con lectura pendiente y cancelaciones
resueltas, rechazadas o pendientes. Las regresiones existentes de acceso, Storage
y Facturaencr se registran aparte junto al build normal y al CI completo.

No se hacen llamadas reales a Storage, Facturaencr, Hacienda, Auth o bases de
datos durante esas pruebas. Los resultados exactos y la publicación se registran
en `CODEX.MD` local. La aceptación productiva con actores reales, las cuotas
acumuladas y los demás consumidores de adjuntos permanecen como pendientes del
plan; este ajuste acredita límites de lectura en estos flujos concretos.
