# P176: prueba aislada de aprobación de gastos y cola de correo

Ámbito: pruebas locales y CI; sin cambios de SQL ni servicios productivos.

## Problema y alcance

`scripts/test-expense-approval-email-db.mjs` cargaba `.env`, abría una conexión
PostgreSQL con el destino ambiental y TLS sin verificación, ejecutaba la migración
histórica de notificaciones y seleccionaba usuarios y datos reales. Antes de las
aserciones actualizaba todas las notificaciones pendientes. El script sí envolvía
el trabajo en una transacción con rollback y no utilizaba un cliente SMTP; no se
afirma que enviara correos reales.

El ajuste convierte esa entrada en una prueba con PostgreSQL WebAssembly en
memoria, actores sintéticos y funciones SQL reales del repositorio. Los cambios
se limitan a la prueba, su fixture, las guardas de arranque, este documento y dos
entradas explícitas de CI. No hay migraciones ni cambios del servicio productivo.

La base de trabajo es `ac0f4c3431b24fcc5b2bf829d2c456b73dca288e`. La fixture
conserva los wrappers y rutas vigentes de solicitud y aprobación, incluidas las
actualizaciones posteriores a la migración original de correo. Los stubs previos
de cola de otras fixtures no se consideran evidencia del motor real.

## Contrato de la prueba

La suite comprueba estos comportamientos del flujo original:

- El envío de una solicitud crea una notificación con el destinatario y nivel
  correctos; el snapshot permanece inmutable cuando cambia la solicitud.
- Repetir el hook de notificación no duplica el trabajo del mismo nivel y actor.
- Los RPC del worker quedan restringidos al servicio y el cliente autenticado
  carece de acceso directo a la cola.
- Claim y finish mantienen el lease y la idempotencia; los reintentos temporales
  conservan el backoff y el máximo de tres intentos.
- La plantilla desactivada, la revocación del rol y el nivel ya resuelto impiden
  que el worker entregue una aprobación obsoleta.

También comprueba leases incorrectos, entregas ambiguas que pasan a INCIERTO sin
reenvío automático, revocación de acceso o rol, destinatarios modificados o
inactivos y claims de servicio falsificados bajo roles SQL de cliente. Las rutas
ejercitadas son UP seguida de aprobación administrativa, y la ruta interna de
Finanzas seguida de aprobación administrativa, con sus actores legítimos.

Las guardas de arranque comprueban los argumentos rechazados antes de cargar la
base temporal, un directorio de trabajo ajeno con `.env` sintético y secretos
canario que no deben leerse ni imprimirse. Los preloads de prueba impiden PG,
archivos de entorno, red y transportes de correo; las sondas positivas deben
demostrar que una excepción capturada no oculta el intento prohibido.

## Ejecución local y CI

Las dos entradas explícitas son:

```powershell
node --test --test-concurrency=1 scripts/test-expense-approval-email-db.mjs scripts/expense-approval-email-entrypoint-safety.test.mjs
```

Las 353 entradas previas del CI mantienen orden y configuración; este ajuste
agrega dos y eleva la lista a 355 archivos. Las pruebas se ejecutan con entorno
saneado y sin credenciales reales. Hay 14 casos funcionales y seis guardas. Las
guardas repiten la suite funcional en dos modos; esas repeticiones no son casos
de negocio adicionales. Sus 28 invocaciones explícitas a Node se contabilizan
aparte, al igual que el hijo interno que crea el propio runner de Node.

Los preloads y el runtime aislado ya existentes permanecen sin cambios. Una
excepción del preloader permite importar `child_process` únicamente desde el
runtime de aislamiento conocido, que instala sus propias barreras; los métodos
de creación de procesos ya están bloqueados antes de ese import. Los argumentos
inválidos se rechazan antes de importar fixtures o PGlite.

Los resultados locales, la revisión y el estado de publicación se registran en
la memoria de trabajo `CODEX.MD`. La configuración de CI por sí sola no acredita
que el workflow remoto haya terminado correctamente.

## Límites

Este ajuste no certifica entrega SMTP, concurrencia física de PostgreSQL nativo,
aceptación de usuarios reales ni todos los workflows de aprobación. La ruta de
tres niveles para agencias tributarias no se ejercita en esta suite. La base
temporal comprueba los tramos reales instalados y los datos sintéticos de la
fixture; no debe sustituir las funciones que se están evaluando por stubs.

Los demás operadores del plan P176, el sandbox C-02 y la protección de rama B03
continúan fuera de este primer ajuste.
