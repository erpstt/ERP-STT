import {fetchSupabase,getSupabaseConfig} from '../../core/database/supabase.client.js';
import {myRoleAccess} from '../security-catalogs/role-access-matrix.module.js';
import {invalidatePurchasingCatalogCache} from './purchasing-catalogs.module.js';

export async function supplierInvoiceDelete(auth:string,id:number,revision?:unknown,confirm=false){
 if(!/^Bearer\s+\S+$/i.test(auth||''))throw Object.assign(Error('Debe iniciar sesión.'),{status:401});
 if(!(await myRoleAccess(auth)).isAdmin)throw Object.assign(Error('Solo el rol Administrador puede eliminar facturas de proveedores.'),{status:403});
 if(!Number.isSafeInteger(id)||id<=0)throw Object.assign(Error('Seleccione una factura válida.'),{status:400});
 if(confirm&&(typeof revision!=='string'||!/^[a-f0-9]{32}$/.test(revision)))throw Object.assign(Error('Abra nuevamente la confirmación de eliminación.'),{status:400});
 const c=getSupabaseConfig();if(!c)throw Error('Supabase no está configurado.');
 const r=await fetchSupabase(new URL('/rest/v1/rpc/admin_supplier_invoice_delete',c.url),{method:'POST',headers:{apikey:c.anonKey,Authorization:auth,'Content-Type':'application/json'},body:JSON.stringify({p_id:id,p_revision:confirm?revision:null,p_confirm:confirm})});
 const result=await r.json();
 if(!r.ok){
  const status=r.status===401?401:result?.code==='42501'?403:result?.code==='55000'||result?.code==='23503'?409:result?.code==='22023'?400:500;
  const safe=new Set(['La factura tiene dependencias que impiden su eliminación.','El asiento o la transacción están compartidos con otros documentos.','La factura cambió. Abra nuevamente la confirmación de eliminación.','La factura tiene apertura, pagos, notas, recepción o procesos relacionados; conserva su historial.','La fecha requiere un período de Compras y GL abierto.','El origen contable de la factura requiere revisión.']);
  throw Object.assign(Error(safe.has(result?.message)?result.message:status===403?'Factura no disponible para este rol y subsidiaria.':'No fue posible eliminar la factura; revise sus dependencias y estado contable.'),{status});
 }
 if(confirm)invalidatePurchasingCatalogCache();
 return result;
}
