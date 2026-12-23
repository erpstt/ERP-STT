import {assertIsolatedTestArgs} from './lib/migration-preview.mjs';
assertIsolatedTestArgs();
await import('./fixtures/tax-calendar-storage-suite.mjs');
