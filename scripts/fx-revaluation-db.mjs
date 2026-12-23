import {runMigrationPreview} from './lib/migration-preview.mjs';

await runMigrationPreview({"entrypoint":"scripts/fx-revaluation-db.mjs","defaultFiles":["20260909090000_fx_revaluation.sql"],"allowFileArgument":false});
