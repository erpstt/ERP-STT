import {runMigrationPreview} from './lib/migration-preview.mjs';

await runMigrationPreview({entrypoint:'scripts/actor-audit-tests.mjs',defaultFiles:['20260913090000_actor_audit_engine.sql'],allowFileArgument:false});
