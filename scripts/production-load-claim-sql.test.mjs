import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {readFile,lstat,realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
assertIsolatedTestArgs();
const {isolatedBudgetControlRuntime}=await import('./fixtures/isolated-budget-control-runtime.mjs');
let runtime,db,claimSql;
const userId=901,otherId=902,ownedId='11111111-1111-4111-8111-111111111176',foreignId='22222222-2222-4222-8222-222222222176';
const tables=['user_roles','user_subsidiaries','sessions','devices','user_company_sessions','user_role_sessions'];
const baseline={user_id:userId,email:'claim-load@example.invalid',password_hash:'synthetic-prior',auth_user_id:null,first_name:'Synthetic',last_name:'Operator',timezone_id:1,is_active:false};
before(async()=>{
 runtime=await isolatedBudgetControlRuntime();
 const [{PGlite},{default:ts}]=await Promise.all([import('@electric-sql/pglite'),import('typescript')]);
 const sourcePath=fileURLToPath(new URL('./lib/production-session-load-runtime.mjs',import.meta.url));
 const info=await lstat(sourcePath);assert.ok(info.isFile()&&!info.isSymbolicLink());assert.equal(await realpath(sourcePath),sourcePath);
 const source=await readFile(sourcePath,'utf8'),ast=ts.createSourceFile('production-session-load-runtime.mjs',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
 assert.equal(ast.parseDiagnostics.length,0);
 const declarations=[];const visit=node=>{if(ts.isVariableDeclaration(node)&&ts.isIdentifier(node.name)&&node.name.text==='claimed')declarations.push(node);ts.forEachChild(node,visit);};visit(ast);
 assert.equal(declarations.length,1,'The actual runtime must contain one reviewed claimed declaration');
 const awaited=declarations[0].initializer;assert.ok(awaited&&ts.isAwaitExpression(awaited));const query=awaited.expression;
 assert.ok(ts.isCallExpression(query)&&ts.isPropertyAccessExpression(query.expression));
 assert.equal(query.expression.expression.getText(ast),'database');assert.equal(query.expression.name.text,'query');
 assert.equal(query.arguments.length,2);assert.ok(ts.isNoSubstitutionTemplateLiteral(query.arguments[0]),'Use the actual fixed SQL literal, never source eval or query reconstruction');
 assert.ok(ts.isArrayLiteralExpression(query.arguments[1]));assert.equal(query.arguments[1].elements.length,7);
 claimSql=query.arguments[0].text;
 db=new PGlite();
 await db.exec('create table public.users(user_id bigint primary key,email text,password_hash text,auth_user_id uuid,first_name text,last_name text,timezone_id bigint,is_active boolean);'+tables.map(table=>'create table public.'+table+'(user_id bigint not null);').join(''));
});
after(async()=>{try{if(db)await db.close();}finally{if(runtime)await runtime.close();}});
async function begin(t,changes={}){
 await db.exec('begin');t.after(()=>db.exec('rollback'));
 const snapshot={...baseline,...changes};
 await db.query('insert into public.users(user_id,email,password_hash,auth_user_id,first_name,last_name,timezone_id,is_active)values($1,$2,$3,$4,$5,$6,$7,$8)',[snapshot.user_id,snapshot.email,snapshot.password_hash,snapshot.auth_user_id,snapshot.first_name,snapshot.last_name,snapshot.timezone_id,snapshot.is_active]);
 return snapshot;
}
const current=async()=>(await db.query('select * from public.users where user_id=$1',[userId])).rows[0];
const claim=snapshot=>db.query(claimSql,[userId,ownedId,snapshot.email,snapshot.password_hash,snapshot.first_name,snapshot.last_name,snapshot.timezone_id]);
test('actual fixed claim SQL acquires exactly the unchanged inactive identity and preserves profile fields',async t=>{
 const snapshot=await begin(t);assert.equal((await claim(snapshot)).rows.length,1);
 assert.deepEqual(await current(),{...snapshot,auth_user_id:ownedId,password_hash:'auth:'+ownedId,is_active:true});runtime.assertClean();
});
test('actual claim SQL retains nullable password/profile snapshots without confusing NULL with a changed value',async t=>{
 const snapshot=await begin(t,{password_hash:null,first_name:null,last_name:null,timezone_id:null});assert.equal((await claim(snapshot)).rows.length,1);
 assert.deepEqual(await current(),{...snapshot,auth_user_id:ownedId,password_hash:'auth:'+ownedId,is_active:true});
});
test('access and session records belonging to a different user never prevent the exact target claim',async t=>{
 const snapshot=await begin(t);await db.query('insert into public.users(user_id,email,is_active)values($1,$2,false)',[otherId,'other@example.invalid']);
 for(const table of tables)await db.query('insert into public.'+table+'(user_id)values($1)',[otherId]);
 assert.equal((await claim(snapshot)).rows.length,1);
 for(const table of tables)assert.equal((await db.query('select user_id from public.'+table)).rows[0].user_id,otherId);
});
for(const[field,value]of [['email','changed-owner@example.invalid'],['password_hash','synthetic-new-password-state'],['first_name','Changed first name'],['last_name','Changed last name'],['timezone_id',2],['is_active',true],['auth_user_id',foreignId]])test('actual claim SQL rejects a pre-claim '+field+' change without overwriting it',async t=>{
 const snapshot=await begin(t);await db.query('update public.users set '+field+'=$1 where user_id=$2',[value,userId]);
 const raced=await current();assert.equal((await claim(snapshot)).rows.length,0);assert.deepEqual(await current(),raced);
 for(const table of tables)assert.equal((await db.query('select * from public.'+table)).rows.length,0);
});
for(const table of tables)test('actual claim SQL rejects newly existing '+table+' rows and preserves that access/session',async t=>{
 const snapshot=await begin(t);await db.query('insert into public.'+table+'(user_id)values($1)',[userId]);
 assert.equal((await claim(snapshot)).rows.length,0);assert.deepEqual(await current(),snapshot);
 assert.deepEqual((await db.query('select user_id from public.'+table)).rows,[{user_id:userId}]);
});
