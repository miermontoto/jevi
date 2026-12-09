import { defineConfig } from 'tsup';

export default defineConfig({
  // en la raíz de dist las dos: connection.ts busca las migraciones en dist/db/migrations
  entry: { index: 'src/index.ts', 'purge-hevy': 'src/cli/purge-hevy.ts' },
  format: ['esm'],
  dts: false,
  clean: true,
  // @platform/* y @jevi/* se publican como fuente ts → bundlearlos
  noExternal: [/^@platform\//, /^@jevi\//],
});
