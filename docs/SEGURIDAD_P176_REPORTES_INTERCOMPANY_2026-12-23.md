# Reportes intercompany: pruebas aisladas

Las dos entradas históricas de préstamos y operaciones comerciales podían cargar el entorno, abrir PostgreSQL y reinstalar SQL antes de ejecutar los casos. Ahora usan PGlite en memoria, datos sintéticos y barreras de IO instaladas antes de importar sus dependencias. Los argumentos inesperados se rechazan antes de inicializar el entorno.

Se ejecutan los motores SQL de consulta y los controles actuales de identidad, sesión, dispositivo y acceso al reporte específico. El permiso genérico de plantillas o el permiso de otro reporte no permite entrar por la función directa ni por el despachador; volver a conceder el permiso específico restablece la consulta.

La batería comprende 35 casos únicos: 12 de préstamos, 11 comerciales y 12 de seguridad de las entradas. Se integra con los 25 casos de errores públicos de clasificados: 60 casos únicos en el lote. La cobertura financiera corresponde al modelo de lectura persistido sintético; no certifica asientos, importadores, operaciones reales ni rendimiento concurrente de PostgreSQL.

No se cambia SQL productivo, configuración, dependencias o permisos. No se ejecutan las entradas originales conectadas, operaciones Auth, correo ni documentos de clientes. El CI incorpora los tres archivos explícitos; queda prohibido descubrir globalmente todas las pruebas mientras existan otros operadores pendientes.
