# Prueba financiera de presentación PDF aislada

La entrada histórica de unificación de factura PDF cargaba entorno, elegía PostgreSQL con credenciales locales y TLS sin verificar, y ejecutaba cambios de factura, cobro y migraciones antes de rollback. Se sustituye por una prueba con PGlite y datos sintéticos. No admite argumentos; el rechazo ocurre antes de importar el fixture.

Se usan los motores reales de factura y cobro y los controles actuales de rol activo, empresa, sesión y dispositivo, instalados después de las dependencias del fixture. Dos líneas gravadas, omisión de preferencias antiguas, edición y ambos setters de presentación conservan el contrato actual. El caso con factura cobrada compara once tablas completas y la cabecera financiera de factura, exceptuando sólo sus dos campos de presentación: líneas comerciales, asientos, mayor, retenciones, cobros y bancos permanecen iguales.

El replay doble de la migración histórica se reemplaza por comprobaciones del catálogo y permisos actuales protegidos. No se modifica SQL del producto ni un control de acceso. El caso no-CR usa el extracto pertinente de la actualización del 18 de diciembre; no acredita toda esa migración, exenciones CR, Hacienda, un PDF renderizado o un navegador.

El paquete del autor pasó 62 definiciones distintas: 11 funcionales, 22 guardas de entrada/I/O y 29 regresiones vigentes de factura y cobro. Los dos defaults de la guarda repiten internamente los once casos funcionales; esos 22 replays no se suman. Se preserva un fallo inicial de expectativa del reporter de Node y su corrección, sin relajar las aserciones financieras. La integración independiente debe volver a comprobar este conjunto junto con los otros ajustes del lote.

Las barreras sostenidas impiden entorno real, PostgreSQL externo, red, SMTP, navegador, procesos y workers. El fixture de cobros existente no instala los triggers productivos de auditoría de actor; esa auditoría no queda certificada por estos casos. PGlite no demuestra bloqueo físico multisesión, rendimiento productivo, estado alojado ni idempotencia de migraciones históricas. C-02 y la aceptación final del PDF en el ERP siguen pendientes.
