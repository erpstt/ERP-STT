// Retired historical live-PG test. Block every invocation before arguments or IO.
process.stderr.write(JSON.stringify({
  mode:'blocked',
  code:'OPERATOR_RETIRED',
  entrypoint:'scripts/test-gentia-brand-db.mjs',
  message:'Esta prueba histórica de marca fue retirada. Use pruebas aisladas y migraciones revisadas con historial para cambios de esquema.',
  appliesSql:false,
  loadsEnvironment:false,
  opensConnections:false,
  executionSupported:false
})+'\n');
process.exitCode=2;
