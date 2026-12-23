// Retired unsafe legacy entrypoint. This live-PG test could replay broad account/subsidiary links and COMMIT with --apply.
// Block every invocation before arguments, credentials, environment loading or IO.
process.stderr.write(JSON.stringify({
  "mode": "blocked",
  "code": "OPERATOR_RETIRED",
  "entrypoint": "scripts/test-all-account-subsidiary-links.mjs",
  "message": "Esta prueba histórica podía cambiar vínculos de cuentas y empresas con COMMIT. Use pruebas aisladas de permisos y migraciones revisadas con historial.",
  "appliesSql": false,
  "loadsEnvironment": false,
  "opensConnections": false,
  "executionSupported": false
})+'\n');
process.exitCode=2;
