import assert from 'node:assert/strict';import{test,before,after}from'node:test';import{PGlite}from'@electric-sql/pglite';import{setupInventoryMasterSecurity}from'./fixtures/setup-inventory-master-security.mjs';
const db=new PGlite();before(()=>setupInventoryMasterSecurity(db,{productCompanyAssignments:true}));after(()=>db.close());
async function tx(t){await db.exec('reset role;begin');t.after(()=>db.exec('rollback;reset role'));}
async function assume(user=1,role=1,sid=1){await db.exec('reset role');await db.query("insert into user_role_sessions values('fixture',$1,$2) on conflict(session_id) do update set user_id=$1,role_id=$2",[user,role]);await db.query("insert into user_company_sessions values('fixture',$1,$2) on conflict(session_id) do update set user_id=$1,subsidiary_id=$2",[user,sid]);await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:`00000000-0000-0000-0000-${String(user).padStart(12,'0')}`,session_id:'fixture'})]);await db.exec('set role authenticated');}
async function denied(sql,p=[],code='42501'){await db.exec('savepoint denial');try{await assert.rejects(db.query(sql,p),e=>e.code===code,sql);}finally{await db.exec('rollback to savepoint denial;release savepoint denial');}}
const save=(k,p,id=null)=>db.query('select save_inventory_master($1,$2,$3) d',[k,p,id]);
const product={display_name:'New synthetic',item_type_id:1,uom_id:1,product_usage:'Compra',purchase_account_id:203,subsidiary_ids:[1],purchase_cost:5,sales_price:0,is_active:true};
const catalog=async()=> (await db.query("select inventory_master_data('products') d")).rows[0].d;

test('productos compartidos se editan con acceso a todas sus empresas y el catálogo sigue acotado',async t=>{
 await tx(t);await assume();
 let data=await catalog();
 assert.deepEqual(data.rows.map(row=>row.product_id),[1,3]);
 const shared=data.rows.find(row=>row.product_id===3);
 assert.equal(shared._master_editable,true);
 assert.deepEqual(shared.subsidiary_ids,[1,2]);
 assert.deepEqual(data.options['organization/subsidiaries'].map(row=>row.subsidiary_id).sort(),[1,2]);
 await save('products',{...product,display_name:'Shared updated',subsidiary_ids:[1,2]},3);
 await assume(1,1,2);
 data=await catalog();
 assert.deepEqual(data.rows.map(row=>row.product_id),[2,3]);
 assert.equal(data.rows.find(row=>row.product_id===3).display_name,'Shared updated');
});

test('mueve el uso entre empresas, conserva la relación histórica y detecta versiones desactualizadas',async t=>{
 await tx(t);
 await db.exec('insert into account_subsidiaries(account_id,subsidiary_id,is_active) values(203,2,true)');
 await assume();
 const snapshot=(await catalog()).rows.find(row=>row.product_id===1);
 const both=(await save('products',{...product,subsidiary_ids:[1,2],_company_revision:snapshot._company_revision},1)).rows[0].d;
 await denied('select save_inventory_master($1,$2,1)',['products',{...product,subsidiary_ids:[2],_company_revision:snapshot._company_revision}],'55000');
 const reassigned=(await save('products',{...product,subsidiary_ids:[2],_company_revision:both._company_revision},1)).rows[0].d;
 assert.deepEqual(reassigned.subsidiary_ids,[2]);
 assert.ok(!(await catalog()).rows.some(row=>row.product_id===1));
 await assume(1,1,2);
 assert.deepEqual((await catalog()).rows.find(row=>row.product_id===1).subsidiary_ids,[2]);
 await save('products',{...product,subsidiary_ids:[1,2],_company_revision:reassigned._company_revision},1);
 await db.exec('reset role');
 const active=(await db.query('select subsidiary_id,is_active from product_subsidiaries where product_id=1 order by subsidiary_id')).rows;
 assert.deepEqual(active,[{subsidiary_id:1,is_active:true},{subsidiary_id:2,is_active:true}]);
});

test('rechaza empresas ajenas, campos ajenos y asignaciones con cuentas incompatibles sin guardar cambios',async t=>{
 await tx(t);await assume();
 const snapshot=(await catalog()).rows.find(row=>row.product_id===1);
 await denied('select save_inventory_master($1,$2,1)',['products',{...product,subsidiary_ids:[1,2],_company_revision:snapshot._company_revision}],'22023');
 await denied('select save_inventory_master($1,$2,null)',['products',{...product,subsidiary_ids:[999]}]);
 await denied('select save_inventory_master($1,$2,null)',['products',{...product,created_by_id:'forged'}],'22023');
 await denied('select save_inventory_master($1,$2,null)',['products',{...product,purchase_account_id:999}],'22023');
 await db.exec('reset role;delete from user_subsidiaries where user_id=1 and subsidiary_id=2');
 await assume();
 const shared=(await catalog()).rows.find(row=>row.product_id===3);
 assert.equal(shared._master_editable,false);
 assert.deepEqual(shared.subsidiary_ids,[1]);
 await denied('select save_inventory_master($1,$2,3)',['products',product]);
 await denied('select save_inventory_master($1,$2,1)',['products',{...product,subsidiary_ids:[1,2],_company_revision:snapshot._company_revision}]);
 assert.deepEqual((await catalog()).rows.find(row=>row.product_id===1).subsidiary_ids,[1]);
});
test('alta producto y asignacion atomicas, edicion propia y campos generados conservados',async t=>{await tx(t);await assume();let p=(await save('products',product)).rows[0].d;assert.ok(p.product_id>=100);assert.equal(p.item_code,'SYN-NEW');await db.exec('reset role');assert.deepEqual((await db.query('select subsidiary_id from product_subsidiaries where product_id=$1',[p.product_id])).rows,[{subsidiary_id:1}]);await assume();await save('products',{...product,display_name:'Updated'},p.product_id);assert.equal((await db.query('select display_name from products where product_id=$1',[p.product_id])).rows[0].display_name,'Updated');});
test('rol sin consulta/escritura, identidad ausente y service_role fallan cerrados',async t=>{await tx(t);await assume(1,2);await denied("select inventory_master_data('products')");await denied('select save_inventory_master($1,$2,null)',['products',product]);await db.exec("reset role;select set_config('request.jwt.claims','{}',false);set role authenticated");await denied("select inventory_master_data('products')");await db.exec('reset role;set role service_role');await denied("select inventory_master_data('products')");});
test('DML directo, TRUNCATE y mapas rechazados incluso con grants antiguos',async t=>{await tx(t);await assume();for(const table of ['products','product_subsidiaries','product_supplier','product_images','barcode','warehouse_locations','bins','item_location_configuration','locations','location_subsidiaries']){await denied(`delete from ${table}`);await denied(`insert into ${table} default values`);await denied(`truncate ${table}`);}await denied('select save_inventory_master($1,$2,1)',['product-subsidiaries',{subsidiary_id:2}]);});
test('campos de origen inmutables y numeros no finitos o negativos rechazados',async t=>{await tx(t);await assume();await denied('select save_inventory_master($1,$2,1)',['products',{...product,item_type_id:2}],'55000');for(const cost of ['NaN','Infinity',-1])await denied('select save_inventory_master($1,$2,null)',['products',{...product,purchase_cost:cost}],'22023');});
test('las ubicaciones siguen administrándose desde el catálogo organizativo',async t=>{
 await tx(t);await assume();
 await denied('select save_inventory_master($1,$2,null)',['locations',{name:'Synthetic location',country_id:1,parent_id:null,subsidiary_ids:[1]}]);
 await denied('select save_inventory_master($1,$2,1)',['locations',{name:'Shared',country_id:1,parent_id:null,subsidiary_ids:[1]}]);
});
test('zona/bin propios, relaciones inmutables y configuracion coherente',async t=>{await tx(t);await assume();const z=(await save('warehouse-locations',{location_id:3,zone_name:'New zone',aisle:'A',rack:'B'})).rows[0].d;const b=(await save('bins',{warehouse_location_id:z.warehouse_location_id,bin_code:'NEW',max_capacity:10})).rows[0].d;await denied('select save_inventory_master($1,$2,$3)',['bins',{warehouse_location_id:2,bin_code:'MOVE'},b.bin_id],'55000');await denied('select save_inventory_master($1,$2,null)',['warehouse-locations',{location_id:2,zone_name:'Foreign'}]);await denied('select save_inventory_master($1,$2,null)',['item-location-configurations',{product_id:1,location_id:3,subsidiary_id:1,preferred_bin_id:2,safety_stock:1,reorder_point:2}]);const cfg=(await save('item-location-configurations',{product_id:1,location_id:3,subsidiary_id:1,preferred_bin_id:b.bin_id,safety_stock:1,reorder_point:2})).rows[0].d;await denied('select save_inventory_master($1,$2,$3)',['item-location-configurations',{average_cost:100},cfg.id]);});
test('adjuntos y proveedores no permiten producto ajeno ni URL insegura',async t=>{await tx(t);await assume();await denied('select save_inventory_master($1,$2,null)',['product-images',{product_id:2,image_url:'https://example.invalid/a.png'}]);await denied('select save_inventory_master($1,$2,null)',['product-images',{product_id:1,image_url:'javascript:alert(1)'}],'22023');const img=(await save('product-images',{product_id:1,image_url:'https://example.invalid/a.png',is_primary:true})).rows[0].d;assert.equal(img.product_id,1);await denied('select save_inventory_master($1,$2,null)',['product-suppliers',{product_id:1,supplier_id:999}]);});
test('referencias no exponen registros completos ni otra subsidiaria; privados no invocables',async t=>{await tx(t);await assume();const d=(await db.query("select inventory_master_data('products') d")).rows[0].d;assert.equal(d.options['organization/locations'],undefined);assert.ok(d.options['accounting/chart-accounts'].every(a=>a.balance===undefined));await denied("select inventory_master_private.product(1,false)");await denied("select inventory_master_data('users')");});
test('fallo al asignar subsidiaria revierte producto completo y conserva historial',async t=>{await tx(t);await db.exec("create function fixture_reject_product_link() returns trigger language plpgsql as $$begin raise exception using errcode='23514',message='Synthetic assignment failure';end$$;create trigger fixture_reject_link before insert on product_subsidiaries for each row execute function fixture_reject_product_link()");await assume();await denied('select save_inventory_master($1,$2,null)',['products',product],'23514');assert.equal((await db.query('select count(*)::int n from products where product_id>=100')).rows[0].n,0);assert.equal((await db.query('select count(*)::int n from stock_movements')).rows[0].n,0);});
