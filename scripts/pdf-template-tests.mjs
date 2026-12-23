process.stderr.write(JSON.stringify({code:'OPERATOR_RETIRED',mode:'blocked',entrypoint:'scripts/pdf-template-tests.mjs',appliesSql:false,loadsEnvironment:false,opensConnections:false,executionSupported:false})+'\n');
process.exitCode=2;
