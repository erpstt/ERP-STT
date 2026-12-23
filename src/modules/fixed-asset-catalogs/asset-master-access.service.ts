import {fetchSupabase,getSupabaseConfig} from '../../core/database/supabase.client.js';
type Action='view'|'create'|'edit'|'delete';
const publicAssetDisposalMessages=new Map<string,ReadonlySet<string>>([
 ['22023',new Set(["Acción inválida.","Código de impuesto inválido.","Complete tipo y motivo de salida.","Falta la clave de la operación.","Indique fecha posterior o igual a la salida y motivo de reversión.","Indique la referencia de la factura externa.","La clave ya corresponde a otra operación.","La cuenta de cobro o CxC debe ser una cuenta de activo.","Las cuentas de salida deben corresponder a gasto, ingreso o deterioro acumulado según su uso.","Monto de venta inválido.","Seleccione impuesto o indique el motivo de exención.","Tipo de operación inválido.","Tipo inválido."])],
 ['55000',new Set(["Concilie el activo a moneda funcional antes de contabilizar su salida.","Configure el tipo de cambio de la fecha de venta.","Contabilice la depreciación al corte antes de generar la factura.","Debe contabilizar la depreciación al corte antes de la salida.","El activo tiene movimientos posteriores; revise su historial.","El activo tiene otra salida o un mantenimiento pendiente.","El activo tiene revaluaciones: concilie su costo contable antes de la salida.","El activo ya está en BAJA.","El asiento no generó movimientos en el libro mayor.","El asiento tiene otra reversión; revise su historial.","El deterioro debe estar contabilizado antes de la salida.","El estado del activo cambió.","El tipo de cambio de la factura no coincide con la venta del activo.","Hay meses pendientes: contabilice la depreciación hasta el mes anterior a la operación.","La depreciación del mes no corresponde al corte solicitado.","La factura tiene cobros o notas. Resuelva sus aplicaciones antes de reversar la venta del activo.","La factura ya está registrada: evite duplicar el ingreso y el impuesto.","La fecha o apertura del activo impide la operación.","La fecha requiere un período contable abierto.","La operación cambió; vuelva a consultarla.","La operación histórica no tiene asiento automático; revise su contabilidad antes de revertirla.","Los saldos del activo no son válidos.","No se generó la factura de venta."])]
]);
export async function assertAssetMasterAccess(authorization:string,resource:string,action:Action){
 if(!/^Bearer\s+\S+$/i.test(authorization))throw Object.assign(new Error('Debe iniciar sesión.'),{status:401});
 const {assertRoleAccess}=await import('../security-catalogs/role-access-matrix.module.js');
 await assertRoleAccess(authorization,resource,action);
}
export async function assetMasterRpc(authorization:string,resource:string,action:Action,name:string,parameters:Record<string,unknown>={}){
 await assertAssetMasterAccess(authorization,resource,action);
 const config=getSupabaseConfig();if(!config)throw Error('Supabase no está configurado.');
 const response=await fetchSupabase(new URL(`/rest/v1/rpc/${name}`,config.url),{method:'POST',headers:{apikey:config.anonKey,Authorization:authorization,'Content-Type':'application/json'},body:JSON.stringify(parameters)});
 const raw=await response.text(),result=raw?JSON.parse(raw):null;
 if(!response.ok){
  const status=response.status===401?401:response.status===403||result?.code==='42501'?403:['55000','23503','23505'].includes(result?.code)?409:['22023','22P02','22007','22008','23514','23502'].includes(result?.code)?400:500;
  if(name==='fixed_asset_disposal_accounting'&&['55000','22023'].includes(result?.code)&&typeof result.message==='string'&&publicAssetDisposalMessages.get(result.code)?.has(result.message))throw Object.assign(new Error(result.message),{status});
  throw Object.assign(new Error(status===401?'La sesión no es válida.':status===403?'El rol activo no puede realizar esta operación.':status===409?'El registro tiene historial o dependencias que impiden el cambio.':status===400?'Revise los datos del activo o categoría.':'No fue posible procesar el maestro de activos.'),{status});
 }
 return result;
}
