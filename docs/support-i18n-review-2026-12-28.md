# Revisión de idiomas del módulo de soporte

Se incorporó el vocabulario de soporte al motor de idiomas para español, inglés y portugués. La revisión incluye listado de casos, panel e indicadores, creación, detalle y respuesta, adjuntos, áreas y categorías, academia, calendario y metas, avisos, configuración del informe de calidad y encuesta pública.

Los textos dinámicos tienen enlaces explícitos de traducción. El vocabulario de soporte no participa en la detección automática global para evitar traducir asuntos, comentarios, nombres y otros datos del usuario. Los atributos de interfaz de los campos de texto se traducen sin modificar su contenido. Las fechas registradas se reformatean al cambiar el idioma.

La revisión visual se realizó con datos sintéticos y capturas del listado en inglés, creación en portugués, configuración y panel en inglés y encuesta en portugués. Las pruebas comprueban los cambios de idioma en vivo, la conservación de borradores, comentarios, selección de nota, archivos y valores de las opciones, y la ausencia de envíos o consultas adicionales al cambiar el idioma. Se mantienen las pruebas funcionales de soporte y las comprobaciones de paridad de claves y parámetros.

No se crearon casos, enviaron respuestas ni guardaron configuraciones en producción. Los nombres de catálogos y el contenido de los casos conservan el idioma en que fueron registrados.
