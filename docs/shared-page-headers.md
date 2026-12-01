# Encabezados de las pantallas de Gentia

El dashboard, los catálogos del ERP y las páginas de los módulos comparten el encabezado azul inspirado en Soporte. Incluye logo, sección, título, descripción y acciones, con distribución adaptable a escritorio y móvil. Soporte conserva su encabezado de referencia.

`public/gentia-page-header.css` define el estilo común. Cada pantalla carga la hoja con versión y usa `.gentia-page-header`, `.gentia-header-logo`, `.gentia-header-copy` y, cuando corresponde, `.gentia-header-actions`. Son elementos estáticos; los campos, vínculos, identificadores, eventos y permisos existentes conservan sus funciones. El encabezado no se aplica a ventanas de diálogo, selectores de contexto ni al inicio de sesión.

Los catálogos Vue se declaran en `public/index.html`, `permission-catalog.html` y `role-access-matrix.html`. Después de modificar sus plantillas, ejecutar `npm run build` y publicar los tres archivos de `public/generated/` junto con las versiones de sus importaciones. La navegación del ERP mantiene sus selectores de empresa, rol e idioma.

Los comprobantes incluyen un banner de pantalla separado mediante `data-gentia-screen-header`. Este banner y los logos decorativos se ocultan al imprimir; el documento conserva su identidad de empresa, logo, folio, detalle y estilos de impresión. Los formularios y reportes mantienen los encabezados y las reglas de impresión originales.

Validación: `npm run test:page-headers`. Recorre todas las páginas con el tema que se sirve en producción para comprobar contraste, distribución en escritorio y móvil y separación de impresión; también prueba dashboard, navegación, catálogos Vue, solicitudes de pago, facturas y Soporte con datos sintéticos, sin modificar datos del ERP.
