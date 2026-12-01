# Encabezados de las pantallas de Gentia

El dashboard, los catálogos del ERP y las páginas de los módulos comparten el encabezado azul inspirado en Soporte. Incluye logo, sección, título, descripción y acciones, con distribución adaptable a escritorio y móvil. Soporte conserva su encabezado de referencia.

`public/gentia-page-header.css` define el estilo común. Cada pantalla carga la hoja con versión y usa `.gentia-page-header`, `.gentia-header-logo`, `.gentia-header-copy` y, cuando corresponde, `.gentia-header-actions`. Son elementos estáticos; los campos, vínculos, identificadores, eventos y permisos existentes conservan sus funciones. El encabezado no se aplica a ventanas de diálogo, selectores de contexto ni al inicio de sesión.

Los catálogos Vue se declaran en `public/index.html`, `permission-catalog.html` y `role-access-matrix.html`. Después de modificar sus plantillas, ejecutar `npm run build` y publicar los tres archivos de `public/generated/` junto con las versiones de sus importaciones. La navegación del ERP mantiene sus selectores de empresa, rol e idioma.

Los comprobantes incluyen un banner de pantalla separado mediante `data-gentia-screen-header`. Este banner y los logos decorativos se ocultan al imprimir; el documento conserva su identidad de empresa, logo, folio, detalle y estilos de impresión. Los formularios y reportes mantienen los encabezados y las reglas de impresión originales.

Validación: `npm run test:page-headers`. Recorre todas las páginas con el tema que se sirve en producción para comprobar contraste, distribución en escritorio y móvil y separación de impresión; también prueba dashboard, navegación, catálogos Vue, solicitudes de pago, facturas y Soporte con datos sintéticos, sin modificar datos del ERP.

## Barra superior y regreso a las opciones

La barra del ERP usa `public/workspace-shell.css` y reúne menú, ruta de navegación, empresa, rol, idioma, actualización y usuario. En pantallas pequeñas los selectores se presentan como controles compactos con nombres accesibles; sus listas se abren debajo de la barra y permiten desplazarse sin desbordar la ventana. Los nombres completos de la empresa y el rol están disponibles en el título del selector.

Se elimina la segunda franja de las páginas integradas que repetía el título y «Volver al módulo». El nombre del módulo en la ruta superior permite regresar a su inicio desde cualquier opción. Cuando se abre una ficha desde un catálogo, aparece **Volver al listado**: cierra la ficha y conserva el listado. **Actualizar pantalla** recarga únicamente la página integrada; **Actualizar listado** consulta de nuevo el catálogo. Mostrar u ocultar el menú, abrir los selectores o cambiar el tamaño de la ventana conserva el documento y sus datos en edición. Estas acciones no cambian la empresa ni el rol activo.

Dentro del ERP también se ocultan los controles locales **Volver al ERP** con `data-gentia-shell-back` y las barras antiguas sin otras acciones con `data-gentia-redundant-nav`. Los elementos permanecen en el documento para conservar sus enlaces y eventos existentes. La regla se limita a pantalla y al contexto `inside-erp-workspace`; se mantienen los regresos específicos, como **Todos los reportes**, **Volver a reportes** y **Ver activos fijos**. Las pantallas integradas cargan la versión actualizada de `workspace-layout.css` desde el servidor. El contenido del encabezado común se presenta en bloque para evitar que estilos antiguos alineen el título y la descripción en una misma fila.
