import {runMigrationPreview} from './lib/migration-preview.mjs';

await runMigrationPreview({"entrypoint":"scripts/journal-type-tests.mjs","defaultFiles":["20260913130000_fix_manual_journal_number_type.sql"],"allowFileArgument":false});
