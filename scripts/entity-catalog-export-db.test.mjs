import assert from 'node:assert/strict';
import {test,before,after,afterEach} from 'node:test';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
assertIsolatedTestArgs();
const {isolatedA08ReportRuntime}=await import('./fixtures/isolated-a08-report-runtime.mjs');
let runtime,db,fixture,assumeSecurityUser,assumeSqlRole,beginIsolatedCase,deniedSql;
before(async()=>{runtime=await isolatedA08ReportRuntime();fixture=await runtime.createDatabase('entity-export');db=fixture.db;({assumeSecurityUser,assumeSqlRole,beginIsolatedCase,deniedSql}=await import('./fixtures/setup-a08-report-operators.mjs'));});
afterEach(()=>runtime?.assertClean());after(async()=>{if(runtime)await runtime.close();});
const value=async(sql,p=[])=>(await db.query(sql,p)).rows[0]?.value;
test('entity-export operator uses isolated current SQL, empty CWD and no inherited credentials',()=>{
 assert.equal(process.cwd(),runtime.directory);for(const key of Object.keys(process.env))assert.doesNotMatch(key,/^(?:SUPABASE|PGPASSWORD|PGHOST|DATABASE_URL|ERP_TEST_|SMTP_(?!ENABLED))/i);
 assert.equal(process.env.DISABLE_BACKGROUND_JOBS,'true');assert.equal(process.env.EMAIL_NOTIFICATIONS_ENABLED,'false');
});

const marker='SYN-EXP-71';
const execute=(catalog,search=marker)=>value('select public.entity_catalog_export_data($1,$2) value',[catalog,search]);
async function seed(t){
 await beginIsolatedCase(db,t);await db.exec('reset role');
 await db.exec("insert into customers(customer_id,customer_number,company_name,tax_id,primary_subsidiary_id,currency_id,credit_limit,email,envio_estado_cuenta_auto)overriding system value values(9001,'SYN-EXP-C','SYN-EXP-71 Cliente asignación secundaria','SYN-EXP-CT',2,2,777.25,'customer-export@example.invalid',false),(9002,'SYN-EXP-CX','SYN-EXP-71 Cliente prohibido','SYN-EXP-CXT',2,2,1,null,false)");
 await db.exec("insert into entity_subsidiaries(customer_id,subsidiary_id,is_primary,credit_limit)values(9001,2,true,777.25),(9001,1,false,555.50),(9002,2,true,1);insert into customer_currencies(customer_id,currency_id,is_primary)values(9001,2,true)");
 await db.exec("insert into suppliers(supplier_id,supplier_number,company_name,tax_id,primary_subsidiary_id,currency_id,email)overriding system value values(9001,'SYN-EXP-P','SYN-EXP-71 Proveedor asignación secundaria','SYN-EXP-PT',2,2,'supplier-export@example.invalid'),(9002,'SYN-EXP-PX','SYN-EXP-71 Proveedor prohibido','SYN-EXP-PXT',2,2,null)");
 await db.exec("insert into entity_subsidiaries(supplier_id,subsidiary_id,is_primary,credit_limit)values(9001,2,true,0),(9001,1,false,0),(9002,2,true,0);insert into supplier_currencies(supplier_id,currency_id,is_primary)values(9001,2,true)");
 await db.exec("insert into employees(employee_id,employee_number,identification,first_name,last_name,subsidiary_id,is_active)overriding system value values(9001,'SYN-EXP-E','SYN-EXP-ET','SYN-EXP-71','Permitido',1,true),(9002,'SYN-EXP-EX','SYN-EXP-EXT','SYN-EXP-71','Prohibido',2,true)");
 await db.exec("insert into role_access_matrix(role_id,resource_key,can_view,can_create,can_edit,can_delete)values(1,'entities:entity-subsidiaries',true,false,false,false),(3,'entities:entity-subsidiaries',true,false,false,false)on conflict(role_id,resource_key)do update set can_view=true");
 await assumeSecurityUser(db);
}
test('customers assigned secondarily remain exportable with the active assignment credit limit',async t=>{
 await seed(t);const result=await execute('customers');assert.equal(result.header.subsidiaryId,1);assert.equal(result.total,1);assert.equal(result.rows[0].id,9001);assert.equal(result.rows[0].isPrimary,false);assert.equal(Number(result.rows[0].creditLimit),555.5);assert.equal(result.rows[0].email,'customer-export@example.invalid');assert.ok(!result.rows.some(row=>row.id===9002));
});
test('supplier export includes secondary assignments and excludes unassigned foreign definitions',async t=>{
 await seed(t);const result=await execute('suppliers');assert.equal(result.total,1);assert.equal(result.rows[0].id,9001);assert.equal(result.rows[0].isPrimary,false);assert.equal(result.rows[0].email,'supplier-export@example.invalid');assert.ok(!result.rows.some(row=>row.id===9002));
});
test('employee export remains on the selected company under the current employee wrapper',async t=>{
 await seed(t);const result=await execute('employees');assert.equal(result.total,1);assert.equal(result.rows[0].id,9001);assert.equal(result.rows[0].isActive,true);assert.ok(!result.rows.some(row=>row.id===9002));
 const definition=await value("select pg_get_functiondef('public.entity_catalog_export_data(text,text)'::regprocedure) value");assert.match(definition,/employee_master_private.access/);
});
test('entity-link export includes both allowed kinds and active assignment properties only',async t=>{
 await seed(t);const result=await execute('entity-subsidiaries');assert.equal(result.total,2);assert.deepEqual(new Set(result.rows.map(row=>row.entityKind)),new Set(['Cliente','Proveedor']));assert.ok(result.rows.every(row=>row.isPrimary===false));assert.ok(result.rows.every(row=>!row.name.toLowerCase().includes('prohibido')));
});
test('case and accent insensitive search run through the actual export engine',async t=>{
 await seed(t);assert.equal((await execute('customers',marker.toLowerCase())).total,1);assert.equal((await execute('customers','asignacion secundaria')).total,1);assert.equal((await execute('suppliers','ASIGNACIÓN SECUNDARIA')).total,1);assert.equal((await execute('employees','no such synthetic name')).total,0);
});
test('each catalog needs its own active-role view grant and casing cannot bypass the check',async t=>{
 await seed(t);await db.exec("reset role;update role_access_matrix set can_view=false where role_id=1 and resource_key='entities:customers'");await assumeSecurityUser(db);
 for(const catalog of ['customers','CUSTOMERS',' Customers '])await deniedSql(db,'select entity_catalog_export_data($1,$2)',[catalog,marker]);
 assert.equal((await execute('suppliers')).total,1);
});
test('unsupported catalogs and oversized search fail before returning export data',async t=>{
 await seed(t);await deniedSql(db,"select entity_catalog_export_data('users','')",[],'22023');await deniedSql(db,"select entity_catalog_export_data('customers',$1)",['x'.repeat(201)],'22023');
});
test('a legitimate company switch changes export scope instead of retaining the former active rows',async t=>{
 await seed(t);const first=await execute('customers');await assumeSecurityUser(db,1,1,2);const second=await execute('customers');assert.equal(first.header.subsidiaryId,1);assert.equal(second.header.subsidiaryId,2);assert.equal(second.total,2);assert.ok(second.rows.every(row=>row.isPrimary===true));assert.ok(second.rows.some(row=>row.id===9002));assert.equal((await execute('employees')).rows[0].id,9002);
});
test('revoking company membership invalidates a selected company even if its session row remains',async t=>{
 await seed(t);await db.exec('reset role;delete from user_subsidiaries where user_id=1 and subsidiary_id=2');await assumeSecurityUser(db,1,1,2);
 for(const catalog of ['customers','suppliers','employees','entity-subsidiaries'])await deniedSql(db,'select entity_catalog_export_data($1,$2)',[catalog,marker]);
});
test('anonymous/service callers, raw writes and private export entrypoints cannot bypass scope',async t=>{
 await seed(t);
 for(const role of ['anon','service_role']){await assumeSqlRole(db,role);await deniedSql(db,"select entity_catalog_export_data('customers','')");}
 await assumeSecurityUser(db);
 await deniedSql(db,"select entity_master_private.entity_catalog_export_data('customers','')");
 for(const table of ['customers','suppliers','employees','entity_subsidiaries'])await deniedSql(db,'delete from '+table);
});
test('revoked registered sessions cannot export otherwise assigned entity catalogs',async t=>{
 await seed(t);assert.equal((await execute('customers')).total,1);await db.exec('reset role;update sessions set revoked_at=now() where user_id=1');await assumeSecurityUser(db);
 for(const catalog of ['customers','suppliers','employees','entity-subsidiaries'])await deniedSql(db,'select entity_catalog_export_data($1,$2)',[catalog,marker]);
});
