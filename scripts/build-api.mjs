import { build } from 'esbuild';

await build({
  entryPoints: ['server/vercel-entry.ts'],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  packages: 'external',
  outfile: 'api/_handler.cjs',
  sourcemap: false,
  logLevel: 'info'
});
