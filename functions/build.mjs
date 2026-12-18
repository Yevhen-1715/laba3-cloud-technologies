// Збирає кожну функцію разом із залежностями в один файл dist/<назва>/index.js.
// Terraform пакує ці каталоги в zip. Менший пакет — коротший холодний старт.
import { rmSync } from 'node:fs';
import { build } from 'esbuild';

const functions = ['authorizer', 'ingest', 'processor', 'history', 'upload-url', 'migrate'];

rmSync('dist', { recursive: true, force: true });
await build({
  entryPoints: Object.fromEntries(functions.map((name) => [`${name}/index`, `src/${name}/index.mjs`])),
  outdir: 'dist',
  bundle: true,
  minify: true,
  keepNames: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['pg-native'],
  logLevel: 'info',
});
