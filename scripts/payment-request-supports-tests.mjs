import {runMigrationPreview} from './lib/migration-preview.mjs';

await runMigrationPreview({"entrypoint":"scripts/payment-request-supports-tests.mjs","defaultFiles":["20260913150000_payment_request_supports.sql"],"allowFileArgument":false});
