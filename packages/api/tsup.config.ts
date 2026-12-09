import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: false,
  clean: true,
  // @platform/* y @jevi/* se publican como fuente ts → bundlearlos
  noExternal: [/^@platform\//, /^@jevi\//],
});
