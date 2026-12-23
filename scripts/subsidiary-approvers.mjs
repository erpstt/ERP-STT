import {runMigrationPreview} from './lib/migration-preview.mjs';

await runMigrationPreview({"entrypoint":"scripts/subsidiary-approvers.mjs","defaultFiles":["20260908140000_subsidiary_approvers.sql"],"allowFileArgument":false});
