# Retiro del smoke histórico de plantillas PDF almacenadas

`scripts/pdf-template-tests.mjs` queda retirado. Cargaba `.env`, construía un cliente PostgreSQL y consultaba la base seleccionada por las credenciales locales, con un host por defecto y TLS sin verificar. Sus dos consultas comprobaban un inventario histórico de nueve tipos, predeterminadas y leyenda fiscal. No tenía barrera de aislamiento ni exigía una selección explícita del destino.

Toda invocación termina ahora con código 2 y un JSON fijo `OPERATOR_RETIRED` en stderr. No importa módulos ni lee argumentos, entorno, credenciales o archivos; tampoco conecta o ejecuta SQL. No hay modo `--live`, `--apply` o `--verify-only` habilitado. El código anterior se inspeccionó como texto; no se ejecutó.

Una guarda nueva prueba 18 invocaciones con credenciales sintéticas y un preloader que impide leer entorno, importar clientes de base de datos o acceder a la red. Usa un CWD temporal vacío, conserva el separador nativo `--` de Node y verifica que no se impriman los canarios ni se creen archivos. Es un caso Node con 18 invocaciones CLI contabilizadas aparte. Sólo esta guarda se agrega al CI explícito.

No se modifican plantillas, registros, migraciones, rutas de edición, renderizado ni las pruebas actuales de permisos o PDF. El inventario almacenado, la unicidad de predeterminadas y la leyenda fiscal quedan como aceptación pendiente mediante un procedimiento actual con destino explícito y acceso autorizado; las pruebas puras existentes no certifican esos datos. Este retiro tampoco corrige el sandbox productivo C-02 ni sustituye la prueba financiera de unificación de factura PDF, que se trata por separado.
