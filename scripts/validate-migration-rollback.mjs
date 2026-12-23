import {runMigrationPreview} from './lib/migration-preview.mjs';

await runMigrationPreview({
  entrypoint:'scripts/validate-migration-rollback.mjs',
  allowFileArgument:true,
  requireFile:true
});
