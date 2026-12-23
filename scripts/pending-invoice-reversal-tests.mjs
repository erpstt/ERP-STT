import {runMigrationPreview} from './lib/migration-preview.mjs';

await runMigrationPreview({"entrypoint":"scripts/pending-invoice-reversal-tests.mjs","defaultFiles":["20260914090000_pending_invoice_reversals.sql"],"allowFileArgument":false});
