import {runMigrationPreview} from './lib/migration-preview.mjs';

await runMigrationPreview({"entrypoint":"scripts/income-statement-matrix-tests.mjs","defaultFiles":["20260913190000_income_statement_dimensions.sql","20260916140000_income_statement_accounting_period_columns.sql"],"allowFileArgument":false});
