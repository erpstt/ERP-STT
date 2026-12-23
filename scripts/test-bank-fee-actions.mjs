// Retired unsafe legacy entrypoint. This live-PG test selected and changed real bank-fee records.
// Block every invocation before arguments, credentials, environment loading or IO.
process.stderr.write(JSON.stringify({
  "mode": "blocked",
  "code": "OPERATOR_RETIRED",
  "entrypoint": "scripts/test-bank-fee-actions.mjs",
  "message": "Esta prueba histórica seleccionaba y modificaba comisiones bancarias reales. Use las pruebas SQL/API aisladas de comisiones; no hay modo de ejecución remota.",
  "appliesSql": false,
  "loadsEnvironment": false,
  "opensConnections": false,
  "executionSupported": false
})+'\n');
process.exitCode=2;
