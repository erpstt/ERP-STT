import {resolve} from 'node:path';

export class ProductionLoadError extends Error {
  constructor(code) { super('El operador de carga fue bloqueado. Consulte su ayuda sin enviar credenciales.'); this.code=code; }
}
const fail=code=>{throw new ProductionLoadError(code);};
const numericOptions={sessions:[120,2,150],'duration-seconds':[300,30,3600],'login-rate':[1,1,10],'login-interval-ms':[2100,200,10000],'think-time-ms':[4500,500,30000],'timeout-ms':[15000,1000,60000]};
const valueOptions=new Set(['base-url','confirm-base-url','project-ref','confirm-project-ref','database-host','confirm-database-host','technical-email','output',...Object.keys(numericOptions)]);
const booleanOptions=new Set(['help','dry-run','confirm-production-load']);
const projectPattern=/^[a-z0-9]{20}$/;
const executionPlans=new WeakSet();
const executionConfigurations=new WeakSet();
const own=(object,key)=>Object.hasOwn(object,key);

function origin(value) {
  let url;try{url=new URL(value);}catch{fail('INVALID_TARGET');}
  if(url.username||url.password||url.search||url.hash||url.pathname!=='/'
      ||(url.protocol!=='https:'&&!(url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname))))fail('INVALID_TARGET');
  return url.origin;
}

export function parseProductionLoadArguments(args=[]) {
  if(!Array.isArray(args)||args.some(value=>typeof value!=='string'))fail('INVALID_ARGUMENTS');
  const options={};
  for(const argument of args){
    const match=/^--([a-z-]+)(?:=([^\r\n\u0000]*))?$/.exec(argument==='-h'?'--help':argument);
    if(!match)fail('INVALID_ARGUMENTS');
    const[,key,value]=match;
    if(own(options,key)||(!valueOptions.has(key)&&!booleanOptions.has(key))
        ||(booleanOptions.has(key)&&value!==undefined)||(valueOptions.has(key)&&!value))fail('INVALID_ARGUMENTS');
    options[key]=value??true;
  }
  if(!args.length)return Object.freeze({mode:'preview'});
  if(own(options,'help')||own(options,'dry-run')){
    if(args.length!==1)fail('INVALID_ARGUMENTS');
    return Object.freeze({mode:own(options,'help')?'help':'preview'});
  }
  if(options['confirm-production-load']!==true)fail('EXECUTION_CONFIRMATION_REQUIRED');
  for(const key of ['base-url','confirm-base-url','project-ref','confirm-project-ref','database-host','confirm-database-host','technical-email'])if(!own(options,key))fail('EXPLICIT_TARGET_REQUIRED');
  const baseUrl=origin(options['base-url']);
  if(baseUrl!==origin(options['confirm-base-url']))fail('TARGET_CONFIRMATION_MISMATCH');
  const projectReference=options['project-ref'];
  if(!projectPattern.test(projectReference)||projectReference!==options['confirm-project-ref'])fail('PROJECT_CONFIRMATION_MISMATCH');
  const databaseHost=options['database-host'];
  if(databaseHost!==options['confirm-database-host']
      ||!(databaseHost===`db.${projectReference}.supabase.co`||/^[a-z0-9]+(?:-[a-z0-9]+)*\.pooler\.supabase\.com$/.test(databaseHost)))fail('DATABASE_CONFIRMATION_MISMATCH');
  const explicitTechnicalEmail=options['technical-email'];
  if(!/^[a-z0-9][a-z0-9._+-]{0,62}@example\.invalid$/.test(explicitTechnicalEmail))fail('INVALID_TECHNICAL_IDENTITY');
  const numbers={};
  for(const[key,[fallback,min,max]]of Object.entries(numericOptions)){
    const raw=options[key]??String(fallback);
    if(!/^\d+$/.test(raw))fail('INVALID_WORKLOAD');
    const value=Number(raw);if(!Number.isSafeInteger(value)||value<min||value>max)fail('INVALID_WORKLOAD');
    numbers[key]=value;
  }
  if(options.output&&(/[\u0000-\u001f\u007f]/.test(options.output)||!options.output.toLowerCase().endsWith('.json')))fail('INVALID_OUTPUT');
  const plan=Object.freeze({mode:'execute',baseUrl,projectReference,databaseHost,explicitTechnicalEmail,
    sessionCount:numbers.sessions,durationSeconds:numbers['duration-seconds'],loginRate:numbers['login-rate'],
    loginIntervalMs:numbers['login-interval-ms'],thinkTimeMs:numbers['think-time-ms'],timeoutMs:numbers['timeout-ms'],
    outputFile:options.output?resolve(options.output):null});
  executionPlans.add(plan);return plan;
}

export function productionLoadPreview(mode='preview') {
  return {mode,entrypoint:'scripts/production-120-session-load.mjs',loadsEnvironment:false,opensConnections:false,performsWorkload:false,
    executionSupported:true,requiresExplicitTarget:true,verifiesDatabaseTls:true,
    usage:'node scripts/production-120-session-load.mjs [--help|--dry-run]',
    executionOptions:['--confirm-production-load','--base-url=<origin>','--confirm-base-url=<same-origin>','--project-ref=<ref>','--confirm-project-ref=<same-ref>','--database-host=<host>','--confirm-database-host=<same-host>','--technical-email=<identity@example.invalid>'],
    optionalOptions:['--sessions=<2..150>','--duration-seconds=<30..3600>','--login-rate=<1..10>','--login-interval-ms=<2100 default>','--think-time-ms=<4500 default>','--timeout-ms=<15000 default>','--output=<private-report.json>'],
    note:'La ejecución modifica Auth y el usuario técnico. Prepare una ventana y un plan de recuperación; la limpieza no garantiza recuperación tras una interrupción. No se cargan archivos .env. Las credenciales se suministran por el entorno del proceso solo al ejecutar.'};
}

export function prepareProductionLoadEnvironment(options,environment) {
  if(!executionPlans.has(options)||!environment||typeof environment!=='object')fail('EXECUTION_CONFIRMATION_REQUIRED');
  // Reject target overrides before reading any secret. Environment never chooses the destination.
  const expectedUrl=`https://${options.projectReference}.supabase.co`;
  if(environment.SUPABASE_URL!==expectedUrl&&environment.SUPABASE_URL!==expectedUrl+'/')fail('ENVIRONMENT_TARGET_MISMATCH');
  if(environment.SUPABASE_DB_HOST&&environment.SUPABASE_DB_HOST!==options.databaseHost)fail('ENVIRONMENT_TARGET_MISMATCH');
  const databaseUser=options.databaseHost.startsWith('db.')?'postgres':`postgres.${options.projectReference}`;
  if(environment.SUPABASE_DB_USER&&environment.SUPABASE_DB_USER!==databaseUser)fail('ENVIRONMENT_TARGET_MISMATCH');
  if(environment.SUPABASE_DB_NAME&&environment.SUPABASE_DB_NAME!=='postgres')fail('ENVIRONMENT_TARGET_MISMATCH');
  for(const key of ['GENTIA_LOAD_BASE_URL','GENTIA_APP_URL'])if(environment[key]&&origin(environment[key])!==options.baseUrl)fail('ENVIRONMENT_TARGET_MISMATCH');
  if(environment.LOAD_TEST_EMAIL&&environment.LOAD_TEST_EMAIL!==options.explicitTechnicalEmail)fail('ENVIRONMENT_TARGET_MISMATCH');
  if(environment.NODE_TLS_REJECT_UNAUTHORIZED==='0')fail('INSECURE_TLS_ENVIRONMENT');
  const rawPort=environment.SUPABASE_DB_PORT??(options.databaseHost.startsWith('db.')?'5432':'6543');
  if(!['5432','6543'].includes(String(rawPort)))fail('INVALID_DATABASE_PORT');
  const certificate=environment.SUPABASE_DB_CA;
  if(certificate!==undefined&&(typeof certificate!=='string'||certificate.length>131072||!certificate.includes('-----BEGIN CERTIFICATE-----')||!certificate.includes('-----END CERTIFICATE-----')))fail('INVALID_DATABASE_CA');
  const required=key=>{const value=environment[key];if(typeof value!=='string'||!value.trim())fail('MISSING_CONFIGURATION');return value;};
  const anonKey=required('SUPABASE_ANON_KEY'),serviceRoleKey=required('SUPABASE_SERVICE_ROLE_KEY');
  const databasePassword=environment.SUPABASE_DB_PASSWORD?required('SUPABASE_DB_PASSWORD'):required('PGPASSWORD');
  const configuration=Object.freeze({...options,supabaseUrl:expectedUrl,anonKey,serviceRoleKey,
    turnstileToken:environment.LOAD_TEST_TURNSTILE_TOKEN||undefined,
    databaseOptions:Object.freeze({host:options.databaseHost,port:Number(rawPort),database:'postgres',user:databaseUser,password:databasePassword,
      ssl:Object.freeze({rejectUnauthorized:true,...(certificate?{ca:certificate}:{})}),connectionTimeoutMillis:10000,statement_timeout:60000})});
  executionConfigurations.add(configuration);return configuration;
}

export function assertPreparedProductionLoadConfiguration(configuration) {
  if(!executionConfigurations.has(configuration))fail('EXECUTION_CONFIRMATION_REQUIRED');
}
