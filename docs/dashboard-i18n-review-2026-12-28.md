# Traducciones del Dashboard gerencial

La interfaz del Dashboard gerencial utiliza claves explícitas en español, inglés y portugués para encabezados, indicadores, comparaciones mensuales, gráficos y sus descripciones accesibles, tabla de actividad, mensajes, metodología y exportaciones de Excel y CSV. Las operaciones recibidas del servidor se traducen por su código estable. Los nombres registrados de empresas, usuarios y roles se conservan; los grupos identificados por el servidor como sistema o autor desconocido tienen etiquetas traducidas.

El período utiliza selectores de mes y año para mostrar los meses en el idioma elegido, independientemente del idioma del navegador. Se mantiene el valor canónico YYYY-MM enviado a la API y el intervalo 2000–2100. El cambio de idioma reformatea números, meses y horas, conserva el período, filtros, búsqueda y operación seleccionada, y no vuelve a consultar la API.

Se revisaron capturas del Dashboard con la metodología desplegada en inglés y portugués, además de la presentación móvil en portugués. Las pruebas con datos sintéticos comprueban la conservación de nombres que coinciden con etiquetas de interfaz, los estados vacíos y de acceso rechazado, las descripciones de los gráficos, los encabezados traducidos de las exportaciones y la conservación de los valores numéricos y fórmulas de Excel. Las pruebas existentes de permisos, agregaciones contables y contexto de empresa siguen aplicando.

El motor de idiomas respeta la prioridad de las claves explícitas sobre las traducciones inferidas. La revisión no modifica registros financieros ni configuraciones en producción.
