import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ProductionLoadError,parseProductionLoadArguments,prepareProductionLoadEnvironment,productionLoadPreview} from './lib/production-load-options.mjs';

export async function runProductionLoadCli(args,environment,{runtimeLoader=()=>import('./lib/production-session-load-runtime.mjs'),stdout=value=>console.log(value),stderr=value=>console.error(value)}={}) {
  let executionStarted=false;
  try {
    const options=parseProductionLoadArguments(args);
    if(options.mode!=='execute'){stdout(JSON.stringify(productionLoadPreview(options.mode)));return 0;}
    const configuration=prepareProductionLoadEnvironment(options,environment);
    const {runProductionSessionLoad}=await runtimeLoader();
    executionStarted=true;
    await runProductionSessionLoad(configuration);
    return 0;
  } catch(error) {
    stderr(JSON.stringify({mode:executionStarted?'failed':'blocked',code:error instanceof ProductionLoadError?error.code:'LOAD_FAILED',
      loadsEnvironment:false,executionStarted,message:'El operador se detuvo. Revise los destinos, la configuración y el estado de recuperación sin compartir credenciales.'}));
    return 2;
  }
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))
  process.exitCode=await runProductionLoadCli(process.argv.slice(2),process.env);
