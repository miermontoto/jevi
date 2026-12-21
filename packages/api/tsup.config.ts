import { defineConfig } from 'tsup';

export default defineConfig({
  // en la raíz de dist todas: connection.ts busca las migraciones en dist/db/migrations
  entry: { index: 'src/index.ts', 'purge-hevy': 'src/cli/purge-hevy.ts', 'restore-routine': 'src/cli/restore-routine.ts', 'probe-routine': 'src/cli/probe-routine.ts', 'replay-ledger': 'src/cli/replay-ledger.ts', 'delete-account': 'src/cli/delete-account.ts', 'seed-demo': 'src/cli/seed-demo.ts' },
  format: ['esm'],
  dts: false,
  clean: true,
  // @platform/* y @jevi/* se publican como fuente ts → bundlearlos
  noExternal: [/^@platform\//, /^@jevi\//],
});
