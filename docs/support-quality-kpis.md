# Informe de calidad de soporte, versión 2

Los nuevos informes se calculan con `quality_data` y se guardan completos en el
snapshot del envío. Los snapshots anteriores conservan su renderer original.

## Corte y comparación

- La cohorte son los casos creados desde el inicio del mes hasta el corte.
- El estado, los ciclos resueltos y las pausas se reconstruyen con los cambios
  de estado registrados en los mensajes. Una respuesta sin cambio de estado no
  crea un nuevo ciclo ni cambia la fecha histórica de resolución.
- La asignación histórica se obtiene del historial de reasignaciones; se usa el
  correo conservado como identidad cuando no se puede recuperar un nombre.
- El mes anterior usa el mismo día y hora de Costa Rica. En el último día del
  mes se compara con el último día del anterior. Los días inexistentes se
  ajustan al último día disponible, incluidos los años bisiestos.
- La comparación es una reconstrucción histórica, no una consulta del estado
  actual etiquetada como pasada. Se señalan historias incompletas y estados no
  verificables. El SLA conservado solo se usa como respaldo limitado para
  resoluciones antiguas de un único ciclo sin cronología completa.

## Definiciones

- Primera respuesta: horas laborales hasta la primera respuesta registrada.
- Resolución: horas laborales del último ciclo, descontando espera del usuario.
  Al reabrir comienza otro ciclo. El SLA se evalúa con su vencimiento reconstruido.
- Reapertura: casos de la cohorte que se reabrieron / casos de la cohorte que
  tuvieron alguna resolución hasta el corte. Cada caso cuenta una vez.
- Primer contacto: resuelto en la primera respuesta humana de una persona del
  equipo distinta del solicitante, sin espera ni reaperturas. Se excluyen las
  historias incompletas y los casos sin un contacto medible del equipo.
- Espera: suma de horas laborales en espera / suma de horas laborales durante
  las que el caso estuvo abierto. Incluye la espera en el denominador y excluye
  períodos en que ya estaba resuelto. Se usan historias completas.
- Cierre mensual: casos que permanecen resueltos al corte y cuya última
  resolución ocurrió en el mes, de cualquier origen / ingresos del mes.
- Movimiento del backlog: pendientes iniciales + ingresos + eventos de reapertura
  - eventos de resolución = pendientes finales. Se informa cualquier diferencia
  sin conciliar. Este balance por eventos complementa el cierre por casos únicos.
- Antigüedad: fechas laborales posteriores a la creación y hasta la fecha del
  corte, según el calendario del caso. Incluye espera y excluye feriados y días
  no laborables. Rangos: 0-2, 3-5, 6-10 y más de 10.
- Mediana: percentil continuo 0,5; con muestra par promedia los dos valores centrales.
- CSAT conserva la última nota por caso y las reglas del módulo de encuestas.

## Metas y lectura

La configuración de Calidad permite ajustar metas de SLA, cierre, umbrales rojos
por cantidad y CSAT opcional. Los valores usados quedan en el snapshot.

Los porcentajes incluyen numerador, denominador y nota de muestra pequeña cuando
hay entre uno y cuatro casos. Un denominador cero muestra Sin muestra, en gris.
Las diferencias de porcentajes se expresan en puntos porcentuales; los tiempos
en horas y los volúmenes en casos. Los pendientes y vencidos son acumulados.

El PDF contiene nueve secciones; CSAT forma parte de 09 Calidad del cierre.
No se modifica la programación ni se envían informes retroactivos automáticamente.
