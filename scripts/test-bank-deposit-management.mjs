// Retired unsafe legacy entrypoint. This live-PG test selected real actors, company context and bank deposits.
// Block every invocation before arguments, credentials, environment loading or IO.
process.stderr.write(JSON.stringify({
  "mode": "blocked",
  "code": "OPERATOR_RETIRED",
  "entrypoint": "scripts/test-bank-deposit-management.mjs",
  "message": "Esta prueba histórica consultaba depósitos y contexto de usuarios reales. Use las pruebas SQL/API aisladas de depósitos; no hay modo de ejecución remota.",
  "appliesSql": false,
  "loadsEnvironment": false,
  "opensConnections": false,
  "executionSupported": false
})+'\n');
process.exitCode=2;
