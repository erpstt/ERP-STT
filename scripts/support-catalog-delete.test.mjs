import test from'node:test';import assert from'node:assert/strict';import{supportDb}from'./fixtures/support-db.mjs';
test('catalog deletion: Administrator only, unused active/inactive items, historical references and stale snapshots',{timeout:120000},async()=>{
 const db=await supportDb();try{
 const action=async(a,p={})=>(await db.query('select public.support_action($1,$2::jsonb) d',[a,JSON.stringify(p)])).rows[0].d;
 const catalogs=async()=>(await action('options')).catalogs;
 const get=async id=>(await catalogs()).find(c=>c.id===id);
 const remove=c=>action('catalog-delete',{id:c.id,kind:c.kind,updated_at:c.updated_at});
 const initial=await action('options');assert.ok(initial.catalogs.every(c=>c.case_count===0&&c.can_delete));assert.deepEqual(initial.subsidiaries.map(s=>s.id),[1]);
 for(const kind of['area','category'])for(const active of[true,false]){const result=await action('catalog-save',{kind,code:`DEL_${kind.toUpperCase()}_${active?'ON':'OFF'}`,name:`Elemento ${kind} ${active}`,active,...(kind==='category'?{assignee_id:2}:{})});const c=await get(result.id);assert.equal(c.can_delete,true);assert.deepEqual(await remove(c),{deleted:true,id:c.id});assert.equal(await get(c.id),undefined);await assert.rejects(remove(c),e=>e.code==='P0002');}
 const area=initial.catalogs.find(c=>c.kind==='area'),category=initial.catalogs.find(c=>c.kind==='category');
 const created=await action('create',{request_id:'80000000-0000-4000-8000-000000000001',subsidiary_id:1,area_id:area.id,category_id:category.id,subject:'Caso para historial',description:'Este caso conserva sus referencias de catálogo.',priority:'MEDIA',files:[]});
 // The old options said unused; creating a case after that snapshot must block deletion.
 await assert.rejects(remove(area),e=>e.code==='23503');await assert.rejects(remove(category),e=>e.code==='23503');assert.equal((await get(area.id)).case_count,1);assert.equal((await get(category.id)).can_delete,false);
 await action('reply',{id:created.id,version:1,request_id:'80000000-0000-4000-8000-000000000002',body:'El caso ya está resuelto.',status:'RESUELTO',files:[]});const history=await action('get',{id:created.id});assert.equal(history.case.status,'RESUELTO');
 await action('catalog-save',{id:area.id,kind:'area',code:area.code,name:area.name,active:false});await assert.rejects(remove(await get(area.id)),e=>e.code==='23503');await assert.rejects(remove(await get(category.id)),e=>e.code==='23503');assert.deepEqual(await action('get',{id:created.id}),history);
 await assert.rejects(db.query('delete from support_private.catalog where id=$1',[category.id]),e=>e.code==='23503');
 const editable=await action('catalog-save',{kind:'area',code:'STALE_DELETE',name:'Antes de editar',active:true}),stale=await get(editable.id);
 await db.query("update support_private.catalog set name='Después de editar',updated_at=updated_at+interval '1 second' where id=$1",[stale.id]);await assert.rejects(remove(stale),e=>e.code==='40001');await assert.rejects(action('catalog-delete',{id:stale.id,kind:'area'}),e=>e.code==='40001');await assert.rejects(action('catalog-delete',{id:'1 OR 1=1',kind:'area'}),e=>e.code==='P0001');await remove(await get(stale.id));
 await db.exec('set role authenticated;');const authenticatedItem=await action('catalog-save',{kind:'area',code:'AUTH_DELETE',name:'Área creada desde la API de usuario',active:true});await remove(await get(authenticatedItem.id));await db.exec('reset role;');
 const kept=(await catalogs()).find(c=>c.active&&c.can_delete);await db.exec("insert into user_roles values(1,2);set test.role='2';set test.admin='no';set role authenticated;");
 const ordinary=await action('options');assert.ok(ordinary.catalogs.every(c=>!('case_count' in c)&&!('can_delete' in c)));await assert.rejects(remove(kept),e=>e.code==='42501');await assert.rejects(db.query("select support_private.admin_action('catalog-delete',$1::jsonb)",[JSON.stringify(kept)]),/permission denied/);await assert.rejects(db.query('delete from support_private.catalog where id=$1',[kept.id]),/permission denied/);
 await db.exec("reset role;set test.role='1';set test.admin='yes';set test.session='no';");await assert.rejects(remove(kept),e=>e.code==='42501');await db.exec("set test.session='yes';set role anon;");await assert.rejects(remove(kept),/permission denied/);
 }finally{await db.close();}
});
