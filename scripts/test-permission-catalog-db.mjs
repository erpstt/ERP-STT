import assert from 'node:assert/strict';
import {test} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';

assertIsolatedTestArgs();
const {isolatedRoleTemplateDatabase,assumeSecurityUser,assumeSqlRole,beginIsolatedCase,deniedSql}=await import('./fixtures/isolated-role-template-security.mjs');
const db=await isolatedRoleTemplateDatabase();
test.after(()=>db.close());
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
const value=async(sql,args=[])=>(await rows(sql,args))[0]?.value;
const matrix=()=>value('select security_role_access_matrix_data(1) value');
const numericIds=items=>items.map(Number).sort((a,b)=>a-b);

test('current catalog returns all synthetic definitions while the matrix selects only operational IDs at different catalog sizes',async t=>{
 await beginIsolatedCase(db,t);
 for(const extra of [0,3]){
  await db.exec('reset role');
  if(extra)await db.exec("insert into permissions(code,module,description,is_operational) select 'SYNTHETIC_EXTRA_'||n,'SYNTHETIC','Synthetic changing catalog',n%2=1 from generate_series(1,3)n");
  const definitions=await rows('select permission_id,code,is_operational from permissions order by permission_id');
  const expected=numericIds(definitions.filter(p=>p.is_operational).map(p=>p.permission_id));
  await assumeSecurityUser(db,4,5);
  const catalog=await value("select security_access_master_list('permissions') value"),data=await matrix();
  assert.deepEqual(numericIds(catalog.map(p=>p.permission_id)),numericIds(definitions.map(p=>p.permission_id)));
  assert.deepEqual(numericIds(data.specialPermissions.map(p=>p.permissionId)),expected);
  assert.ok(data._revision);
  const options=await value("select security_access_master_options('permissions') value");
  assert.equal(options.canView,true);
  for(const action of ['canCreate','canEdit','canDelete'])assert.equal(options[action],false);
 }
});

test('permission definitions and role assignments reject direct DML for central administrators and service callers',async t=>{
 await beginIsolatedCase(db,t);
 const before=await rows('select permission_id,code,is_operational from permissions order by permission_id');
 for(const role of ['administrator','service_role']){
  if(role==='administrator')await assumeSecurityUser(db,4,5);else await assumeSqlRole(db,role);
  for(const sql of ["insert into permissions(code) values('SYNTHETIC_FORBIDDEN')","update permissions set is_operational=false","delete from permissions","truncate permissions","insert into role_permissions(role_id,permission_id) values(1,1)","update role_permissions set role_id=2","delete from role_permissions","truncate role_permissions"])
   await deniedSql(db,sql);
 }
 await db.exec('reset role');assert.deepEqual(await rows('select permission_id,code,is_operational from permissions order by permission_id'),before);
});

test('the revisioned matrix API assigns operational IDs and rejects technical IDs, stale revisions and the legacy signature atomically',async t=>{
 await beginIsolatedCase(db,t);await assumeSecurityUser(db,4,5);
 const initial=await matrix(),selected=initial.specialPermissions.at(-1).permissionId;
 const result=await value('select security_save_access_matrix($1,$2,$3,$4) value',[1,[],[selected],initial._revision]);
 assert.equal(result.success,true);assert.equal(result.specialSaved,1);
 const saved=await matrix();assert.deepEqual(saved.specialPermissions.filter(p=>p.enabled).map(p=>p.permissionId),[selected]);
 const internal=await value("select permission_id value from permissions where code='SYNTHETIC_INTERNAL'");
 await deniedSql(db,'select security_save_access_matrix($1,$2,$3,$4)',[1,[],[internal],saved._revision],'22023');
 await deniedSql(db,'select security_save_access_matrix($1,$2,$3,$4)',[1,[],[],initial._revision],'55000');
 await deniedSql(db,'select security_save_role_access_matrix($1,$2,$3)',[1,[],[selected]]);
 await deniedSql(db,'select access_admin_private.security_save_role_access_matrix($1,$2,$3)',[1,[],[selected]]);
 assert.deepEqual(await matrix(),saved);
});

test('delegated matrix grants, anonymous callers, removed company context and revoked sessions cannot administer the catalog',async t=>{
 await beginIsolatedCase(db,t);
 await db.exec("insert into role_access_matrix(role_id,resource_key,can_view,can_create,can_edit,can_delete) values(1,'security:role-access-matrix',true,true,true,true)");
 await assumeSecurityUser(db,1,1);await deniedSql(db,'select security_role_access_matrix_data(1)');
 for(const role of ['anon','service_role']){await assumeSqlRole(db,role);await deniedSql(db,"select security_access_master_list('permissions')");}
 await assumeSecurityUser(db,4,5);await db.exec('reset role;delete from user_company_sessions where user_id=4;set role authenticated');
 await deniedSql(db,"select security_access_master_list('permissions')");
 await db.exec('reset role;update sessions set revoked_at=now() where user_id=4');
 await assumeSecurityUser(db,4,5);await deniedSql(db,'select security_role_access_matrix_data(1)');
});
