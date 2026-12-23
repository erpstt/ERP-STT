// Public validation contract attested from current catalog definitions; no live IO.
export const allowedReceivableMessages=Object.freeze({
 '22023':Object.freeze(['Seleccione una marca válida.','Complete acreedor financiero, número de operación y vencimiento.']),
 '40001':Object.freeze(['Otro usuario cambió esta marca. Consulte nuevamente el informe.','Otro usuario cambió los datos. Consulte nuevamente el informe.']),
 P0001:Object.freeze(['No tiene acceso a la subsidiaria seleccionada.','La fecha de corte es obligatoria.','Configure la moneda USD para generar el consolidado.','La subsidiaria y la fecha de corte son obligatorias.'])
});
export const receivableFailure='No fue posible procesar el informe.';
export const receivableConflict='Los datos cambiaron. Consulte nuevamente el informe.';
export const receivableRpcNames=Object.freeze(['run_classified_receivables_report','set_receivable_discount_mark','save_receivable_discount_operation']);
