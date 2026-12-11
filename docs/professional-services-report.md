# Servicios y Honorarios Profesionales · Administrativos

Se encuentra en Informes, sección de informes operativos. Requiere el permiso
de consulta `reports:professional-services` y el acceso al módulo de informes.
El catálogo de la matriz de roles incorpora el nuevo permiso sin copiar ni
modificar permisos de otros roles.

Incluye el grupo contable 613 y todos sus descendientes por jerarquía, aunque
una cuenta tenga una numeración distinta. La fuente monetaria es el Mayor del
libro principal activo de cada empresa. No se suman libros secundarios.

El importe es débito menos crédito. La clasificación externa incluye FAC_PRO,
NC_PRO y ND_PRO y los diarios históricos identificados como factura o nota de
proveedor. Interno incluye los tipos del módulo Contabilidad, salvo solicitudes
de pago. Una reversión hereda el origen de su diario original. Los restantes
movimientos se muestran como Otros orígenes para no perder parte del grupo 613.
El original anulado y su reversión se conservan en las fechas contabilizadas;
no se elimina el original del cálculo si su impacto sigue en el Mayor.

Las dimensiones solo se proyectan desde las líneas cuando la combinación
completa transacción/cuenta/libro coincide exactamente con sus impactos del
Mayor en fecha, débito y crédito local. Se comparan multiconjuntos, incluyendo
líneas idénticas. Un conjunto sin prueba conserva el importe del Mayor con
dimensiones no verificables, sin asignarlo arbitrariamente a otra línea.
Los filtros dimensionales excluyen esas líneas y muestran una advertencia.

Moneda local admite varias empresas si comparten moneda. USD usa la función de
conversión del estado de resultados y su tasa promedio mensual para gastos,
por empresa y mes. Una tasa faltante bloquea el informe; no se sustituye por
una tasa actual ni se muestra un total parcial. Este informe no realiza
eliminaciones intercompañía ni altera la contabilidad.

Las columnas pueden ser Total, Departamento, Ubicación, Subsidiaria, Centro de
costos o Mes. La matriz muestra una sola fila por cuenta y columnas de Interno,
Externo y Total. Cuando existen otros orígenes se agrega su columna para conservar
la conciliación. Cada dimensión seleccionada repite este desglose y se muestra
el total general de la cuenta al final.
El detalle enlaza al diario. Su búsqueda y paginación no cambian los importes
del resumen ni limitan las descargas.

Excel contiene matriz, detalle completo y tasas; CSV contiene matriz y detalle con
metadatos de filtros y moneda. El PDF presenta el resumen, explicaciones y toda
la matriz en paneles legibles de hasta dos dimensiones por tabla. Su columna
Total identifica el total general de la fila, repetido cuando hay varios paneles.

Se permiten hasta 20 000 líneas por consulta. Si se supera ese límite se pide
reducir el rango o las empresas; nunca se ofrece una descarga truncada.
Cambiar filtros, empresa o rol invalida el resultado y cancela consultas o
descargas pendientes para evitar mezclar contextos.
