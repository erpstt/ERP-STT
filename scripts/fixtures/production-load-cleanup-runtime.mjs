// Synthetic collaborators for the actual production-load runtime, never a live load.
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {parseProductionLoadArguments,prepareProductionLoadEnvironment} from '../lib/production-load-options.mjs';
export const cleanupScenarios=Object.freeze([
 'existing-role','existing-subsidiary','existing-session','existing-device','existing-company-context','existing-role-context',
 'missing-role','missing-company','auth-failure','invalid-auth-id','prepare-update-failure','prepare-insert-failure','claim-race',
 'race-email','race-password','race-first-name','race-last-name','race-timezone',
 'owned-cleanup','modern-service-key','lost-auth-owner','lost-password-owner','lost-email-owner','lost-active-owner','lost-user','commit-reply-lost','forged-configuration'
]);
const ownedId='11111111-1111-4111-8111-111111111176',foreignId='22222222-2222-4222-8222-222222222176';
const ref='abcdefghijklmnopqrst',base='https://cleanup-load.example.invalid',supabase='https://'+ref+'.supabase.co';
const email='cleanup-load@example.invalid',userId=901;
const mapping={'existing-role':'user_roles','existing-subsidiary':'user_subsidiaries','existing-session':'sessions','existing-device':'devices','existing-company-context':'user_company_sessions','existing-role-context':'user_role_sessions'};
const accessTables=['user_roles','user_subsidiaries','sessions','devices','user_company_sessions','user_role_sessions'];
const snapshotColumns={user_roles:'role_id',user_subsidiaries:'subsidiary_id',sessions:'session_id',devices:'device_id',login_history:'history_id',password_history:'history_id',user_company_sessions:'session_id',user_role_sessions:'session_id'};
const clone=value=>structuredClone(value);
export async function runSyntheticCleanupScenario(scenario){
 assert.ok(cleanupScenarios.includes(scenario),'Known synthetic scenario required');
 let state={user:{user_id:userId,email,password_hash:'synthetic-prior-hash',auth_user_id:null,first_name:'Synthetic',last_name:'Operator',timezone_id:1,is_active:false},
  tables:{user_roles:[],user_subsidiaries:[],sessions:[],devices:[],user_company_sessions:[],user_role_sessions:[],login_history:['501'],password_history:['601']}};
 if(mapping[scenario])state.tables[mapping[scenario]]=['701'];
 const initial=clone(state);let expected=clone(initial),transaction,phase='prepare',commitLost=false,closed=false;
 const serviceKey=scenario==='modern-service-key'?'sb_secret_'+'fake':'fake-service';
 const stats={clients:0,connections:0,ended:0,authCreates:0,authDeletes:0,loginAttempts:0,claims:0,claimedRows:0,preparationDml:0,cleanupDml:0,cleanupDeletes:0,ownershipLocks:0,unexpectedIo:0,claimGuardsPresent:false,secretConfigurationFrozen:false};
 process.on('exit',()=>{if(stats.unexpectedIo){process.stderr.write('P176_LOAD_CLEANUP_BLOCKED:unexpected-collaborator\n');process.exitCode=86;}});
 const reject=()=>{stats.unexpectedIo++;throw Error('SYNTHETIC_UNEXPECTED_IO');};
 const rows=value=>({rows:value,rowCount:value.length});
 class Client{
  constructor(configuration){
   stats.clients++;assert.equal(configuration.host,'db.'+ref+'.supabase.co');assert.equal(configuration.user,'postgres');
   assert.equal(configuration.password,'fake-database');assert.equal(configuration.ssl.rejectUnauthorized,true);
   stats.secretConfigurationFrozen=Object.isFrozen(configuration)&&Object.isFrozen(configuration.ssl);
  }
  async connect(){stats.connections++;}
  async end(){stats.ended++;closed=true;}
  async query(sql,parameters=[]){
   const q=sql.replace(/\s+/g,' ').trim().toLowerCase();
   if(q==='begin'){assert.equal(transaction,undefined);transaction=clone(state);return rows([]);}
   if(q==='rollback'){if(transaction)state=clone(transaction);transaction=undefined;return rows([]);}
   if(q==='commit'){
    assert.ok(transaction);transaction=undefined;
    if(scenario==='commit-reply-lost'&&!commitLost&&phase==='prepare'){commitLost=true;throw Error('Synthetic commit reply lost');}
    return rows([]);
   }
   if(q.startsWith('select user_id,email,password_hash,auth_user_id::text,first_name,last_name,timezone_id,is_active from public.users where lower(email)=$1')){
    assert.deepEqual(parameters,[email]);return rows([clone(state.user)]);
   }
   const snapshot=/^select ([a-z_]+)::text id from public\.([a-z_]+) where user_id=\$1 order by ([a-z_]+)$/.exec(q);
   if(snapshot){
    const[,column,table,order]=snapshot;assert.equal(snapshotColumns[table],column);assert.equal(order,column);assert.deepEqual(parameters,[userId]);
    return rows(state.tables[table].map(id=>({id})));
   }
   if(q.startsWith('select role_id from public.roles '))return rows(scenario==='missing-role'?[]:[{role_id:7}]);
   if(q.startsWith('select subsidiary_id from public.subsidiaries '))return rows(scenario==='missing-company'?[]:[{subsidiary_id:9}]);
   if(q.startsWith("update public.users u set auth_user_id=$2::uuid,password_hash='auth:'||$2,is_active=true")){
    assert.deepEqual(parameters,[userId,ownedId,initial.user.email,initial.user.password_hash,initial.user.first_name,initial.user.last_name,initial.user.timezone_id]);stats.claims++;stats.preparationDml++;
    stats.claimGuardsPresent=q.includes('u.is_active=false')&&q.includes('u.auth_user_id is null')&&q.includes('returning u.user_id')
      &&accessTables.every(table=>q.includes('not exists(select 1 from public.'+table+' '));
    assert.equal(stats.claimGuardsPresent,true,'Conditional claim must protect all six existing-access/session tables');
    if(scenario==='prepare-update-failure')throw Error('Synthetic preparation update failure');
    if(scenario==='claim-race'){
     state.tables.user_roles=['771'];transaction.tables.user_roles=['771'];expected=clone(state);
    }
    const races={'race-email':['email','new-owner@example.invalid'],'race-password':['password_hash','synthetic-changed-hash'],'race-first-name':['first_name','New owner'],'race-last-name':['last_name','Changed surname'],'race-timezone':['timezone_id',2]};
    if(races[scenario]){const[field,value]=races[scenario];state.user[field]=value;transaction.user[field]=value;expected=clone(state);}
    const profileFields=['email','password_hash','first_name','last_name','timezone_id'];
    if(state.user.is_active||state.user.auth_user_id||accessTables.some(table=>state.tables[table].length)||profileFields.some((field,index)=>state.user[field]!==parameters[index+2]))return rows([]);
    state.user.auth_user_id=ownedId;state.user.password_hash='auth:'+ownedId;state.user.is_active=true;stats.claimedRows++;return rows([{user_id:userId}]);
   }
   const insert=/^insert into public\.(user_roles|user_subsidiaries)\(user_id,(role_id|subsidiary_id)\) values\(\$1,\$2\)/.exec(q);
   if(insert){
    assert.equal(parameters[0],userId);stats[phase==='cleanup'?'cleanupDml':'preparationDml']++;
    if(scenario==='prepare-insert-failure'&&phase==='prepare')throw Error('Synthetic preparation assignment failure');
    const table=insert[1],id=String(parameters[1]);if(!state.tables[table].includes(id))state.tables[table].push(id);return rows([]);
   }
   if(q==='select auth_user_id::text as auth_user_id,password_hash,email,is_active from public.users where user_id=$1 for update'){
    assert.deepEqual(parameters,[userId]);phase='cleanup';stats.ownershipLocks++;
    return rows(state.user?[clone(state.user)]:[]);
   }
   const deletion=/^delete from public\.([a-z_]+) where user_id=\$1(?: and not \(history_id::text=any\(\$2::text\[\]\)\))?$/.exec(q);
   if(deletion){
    assert.equal(phase,'cleanup');assert.equal(parameters[0],userId);const table=deletion[1];assert.ok(Object.hasOwn(state.tables,table));
    stats.cleanupDml++;stats.cleanupDeletes++;
    state.tables[table]=q.includes(' and not ')?state.tables[table].filter(id=>parameters[1].includes(id)):[];return rows([]);
   }
   if(q.startsWith('update public.users set email=$2,password_hash=$3,auth_user_id=$4::uuid,first_name=$5,last_name=$6,timezone_id=$7,is_active=$8 where user_id=$1')){
    assert.equal(phase,'cleanup');assert.equal(parameters[0],userId);stats.cleanupDml++;
    Object.assign(state.user,{email:parameters[1],password_hash:parameters[2],auth_user_id:parameters[3],first_name:parameters[4],last_name:parameters[5],timezone_id:parameters[6],is_active:parameters[7]});return rows([]);
   }
   if(q.startsWith('select (select count(*)::int from public.sessions where user_id=$1) sessions,')){
    assert.deepEqual(parameters,[userId]);return rows([{sessions:state.tables.sessions.length,devices:state.tables.devices.length,company_sessions:state.tables.user_company_sessions.length,
     role_sessions:state.tables.user_role_sessions.length,roles:state.tables.user_roles.length,subsidiaries:state.tables.user_subsidiaries.length,login_history:state.tables.login_history.length,
     password_history:state.tables.password_history.length,email:state.user.email,password_hash:state.user.password_hash,first_name:state.user.first_name,last_name:state.user.last_name,
     timezone_id:String(state.user.timezone_id),is_active:state.user.is_active,auth_detached:state.user.auth_user_id===null}]);
   }
   return reject();
  }
 }
 const fakeModule=Symbol.for('p176-production-cleanup-pg');assert.equal(globalThis[fakeModule],undefined);globalThis[fakeModule]={Client};
 const hook=registerHooks({resolve(specifier,context,next){return specifier==='pg'?{url:'p176-production-cleanup:pg',shortCircuit:true}:next(specifier,context);},
  load(url,context,next){return url==='p176-production-cleanup:pg'?{format:'module',source:'export default globalThis[Symbol.for("p176-production-cleanup-pg")];',shortCircuit:true}:next(url,context);}});
 globalThis.fetch=async(url,init={})=>{
  const target=new URL(String(url));if(target.username||target.password||target.search||target.hash)return reject();
  const method=init.method??'GET',headers=new Headers(init.headers);
  assert.equal(init.redirect,'error','The actual runtime must prohibit redirects on every request');
  if(target.origin===base&&target.pathname==='/api/health'&&method==='GET')return Response.json({status:'ok'});
  if(target.origin===supabase&&target.pathname==='/auth/v1/admin/users'&&method==='POST'){
   assert.equal(headers.get('Authorization'),scenario==='modern-service-key'?null:'Bearer fake-service');assert.equal(headers.get('apikey'),serviceKey);
   const payload=JSON.parse(init.body);assert.equal(payload.email,email);assert.equal(payload.email_confirm,true);assert.equal(payload.user_metadata.technical_load_test,true);
   stats.authCreates++;
   return scenario==='auth-failure'?Response.json({message:'Synthetic Auth creation failure'},{status:500}):Response.json({id:scenario==='invalid-auth-id'?'00000000-0000-0000-0000-000000000000':ownedId});
  }
  if(target.origin===supabase&&target.pathname==='/auth/v1/admin/users/'+ownedId&&method==='DELETE'){
   assert.equal(headers.get('Authorization'),scenario==='modern-service-key'?null:'Bearer fake-service');assert.equal(headers.get('apikey'),serviceKey);stats.authDeletes++;return Response.json({});
  }
  if(target.origin===base&&target.pathname==='/api/auth/login'&&method==='POST'){
   stats.loginAttempts++;assert.equal(headers.has('Authorization'),false);assert.equal(JSON.parse(init.body).email,email);
   // Model a partial login response failure after owned operational rows existed.
   for(const table of ['sessions','devices','user_company_sessions','user_role_sessions'])state.tables[table]=['801'];
   state.tables.login_history.push('502');state.tables.password_history.push('602');
   if(scenario==='lost-auth-owner')state.user.auth_user_id=foreignId;
   if(scenario==='lost-password-owner')state.user.password_hash='synthetic-foreign-hash';
   if(scenario==='lost-email-owner')state.user.email='other-owner@example.invalid';
   if(scenario==='lost-active-owner')state.user.is_active=false;
   if(scenario==='lost-user')state.user=null;
   if(scenario.startsWith('lost-'))expected=clone(state);
   return Response.json({message:'Synthetic stop before workload'},{status:500});
  }
  return reject();
 };
 const args=['--confirm-production-load','--base-url='+base,'--confirm-base-url='+base,'--project-ref='+ref,'--confirm-project-ref='+ref,'--database-host=db.'+ref+'.supabase.co','--confirm-database-host=db.'+ref+'.supabase.co','--technical-email='+email,'--sessions=2','--duration-seconds=30'];
 const options=parseProductionLoadArguments(args),configuration=prepareProductionLoadEnvironment(options,{SUPABASE_URL:supabase,SUPABASE_ANON_KEY:'fake-public',SUPABASE_SERVICE_ROLE_KEY:serviceKey,SUPABASE_DB_PASSWORD:'fake-database'});
 let stopped=false;
 try{
  const {runProductionSessionLoad}=await import('../lib/production-session-load-runtime.mjs');
  await runProductionSessionLoad(scenario==='forged-configuration'?{...configuration}:configuration);
 }catch{stopped=true;}
 finally{hook.deregister();delete globalThis[fakeModule];}
 assert.equal(stopped,true,'Every synthetic scenario must stop before full workload');
 assert.equal(stats.unexpectedIo,0,'Only the declared memory collaborators may be reached');
 assert.deepEqual(state,expected,'Pre-existing, rolled-back or foreign-owned state must remain exact; owned changes must be restored');
 return {scenario,...stats,stopped,closed:closed||stats.connections===0,stateMatchesExpected:true,priorHistoriesPreserved:state.tables.login_history.includes('501')&&state.tables.password_history.includes('601'),fullWorkloadExecuted:false};
}
