# C-02: compilación aislada del worker PDF

El despliegue Railway `84848a66-e38a-4fa1-9c85-4ede3b91da6c` falló antes de iniciar Chromium. El Dockerfile ejecutaba el proyecto TypeScript completo del ERP sin copiar `public/`; los módulos nuevos de notificaciones y reportes importan tres archivos de esa carpeta. Los registros muestran TS2307, errores derivados TS7006 y salida 2. La cancelación paralela de apt no demuestra un fallo independiente de instalación.

El worker ahora compila con `services/pdf-renderer/tsconfig.json`, que incluye únicamente `src/core/security/pdf-renderer.ts`. Conserva la salida requerida `dist/core/security/pdf-renderer.js` y exige `noEmitOnError`. El Dockerfile copia esa configuración y la utiliza en el paso de compilación. El contexto permanece sin archivos públicos, documentos ni configuración del ERP.

La imagen, dependencias, usuario `node`, sandbox de Chromium, transporte privado, credencial independiente y comando de arranque se conservan. No cambia el código del renderizador ni el servidor del worker.

`scripts/pdf-worker-build.test.mjs` reproduce el fallo del compilador anterior sobre el contexto de construcción y comprueba la compilación exclusiva, importación funcional, aislamiento respecto a errores ajenos y ausencia de emisión ante errores del renderer. Los cuatro casos pasan con datos sintéticos, entorno saneado y barreras de red, navegador y procesos secundarios en las comprobaciones de importación.

`scripts/pdf-worker-smoke.mjs` permite comprobar desde el ERP el servicio privado con contenido fijo sintético: salud inicial/final, sandbox requerido, rechazos de autenticación y JSON, dos generaciones con MIME y firma PDF, tiempo y tamaño acotados. No consulta base de datos, usuarios, documentos o correo. La salida contiene únicamente estados, tamaños y categorías fijas de error. El comando no acepta argumentos ni destinos del operador y nunca imprime el token.

CI incorpora las dos pruebas nuevas conservando los 289 archivos anteriores y sus controles de compilación, PDF real, dependencias y secretos.

También incorpora las suites heredadas `pdf-security` y `pdf-worker`. El fixture HTTP requiere los permisos específicos por reporte incorporados posteriormente; se actualizan sus grants ficticios conservando las denegaciones y expectativas 400/401/403/413. Las tres pruebas de navegador optativas conservan esa condición; el paso previo de CI sigue exigiendo un PDF real seguro.

La comprobación privada previa al cambio devolvió health 503 y render 503. Los registros del worker anterior muestran `SandboxDenied` y readiness `blocked` el 22 de diciembre a las 23:09:14 Costa Rica. Existían arranques anteriores listos, lo que no acredita este arranque. El hilo público fue cerrado automáticamente por inactividad, sin confirmación humana de compatibilidad. La corrección de compilación no se presenta como corrección del perfil de ejecución de Railway.

Referencias: [configuración TypeScript](https://www.typescriptlang.org/tsconfig/), [Dockerfiles en Railway](https://docs.railway.com/builds/dockerfiles) e [hilo público de soporte](https://station.railway.com/questions/non-root-chromium-sandbox-fails-in-isola-2d92dedb).

Validación local: build ERP Vue/TypeScript correcto; 4/4 pruebas de compilación aislada; 22/22 del operador sintético; batería final de 19 casos con 16 aprobados, cero fallos y tres pruebas de navegador optativas omitidas. Son 38 casos activos únicos aprobados, sin contar las tres omisiones como éxitos. Los dos fallos iniciales del fixture HTTP y sus evidencias se conservan; el fixture final añade permisos específicos, exige 403 con solo el permiso general y ejecuta el servidor desde un directorio temporal vacío para no cargar el `.env` del workspace. La revisión independiente está aprobada.

CI conserva exactamente los 289 archivos anteriores y añade cuatro, para 293 rutas únicas, sin cambiar los controles previos. Publicación, CI final e imagen efectiva en Railway se siguen por separado. No se dispone de un motor Docker local; el contexto TypeScript no certifica la imagen Linux real.

C-02 sigue abierto hasta confirmar un nuevo despliegue efectivo, salud privada 200 y generaciones sintéticas repetidas con sandbox, además de la aceptación funcional prevista en el paso 12. Un estado `Skipped` o un único health exitoso no certifica estabilidad de reconstrucción.
