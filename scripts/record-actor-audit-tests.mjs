import {runMigrationPreview} from './lib/migration-preview.mjs';

await runMigrationPreview({"entrypoint":"scripts/record-actor-audit-tests.mjs","defaultFiles":["20260913110000_record_actor_audit_view.sql"],"allowFileArgument":false});
