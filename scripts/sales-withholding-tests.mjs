import {runMigrationPreview} from './lib/migration-preview.mjs';

await runMigrationPreview({"entrypoint":"scripts/sales-withholding-tests.mjs","defaultFiles":["20260913170000_sales_invoice_customer_withholdings.sql"],"allowFileArgument":false});
