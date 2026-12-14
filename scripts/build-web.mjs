// 构建 web/app.js：esbuild 打包 + minify + IIFE，styles.css 以文本内联进 bundle。
// 用法：node scripts/build-web.mjs [--no-minify]

import * as esbuild from 'esbuild';
import { stat, readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outfile = path.join(root, 'web/app.js');
const minify = !process.argv.includes('--no-minify');
const started = Date.now();

try {
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'web/src/main.js')],
    outfile,
    bundle: true,
    minify,
    sourcemap: false,
    format: 'iife',
    target: 'es2020',
    platform: 'browser',
    loader: { '.css': 'text' },
    absWorkingDir: root,
    legalComments: 'none',
    logLevel: 'silent',
    metafile: true,
  });

  const info = await stat(outfile);
  const bytes = await readFile(outfile);
  const gzip = gzipSync(bytes).length;
  const inputs = Object.keys(result.metafile.inputs).filter((file) => !file.startsWith('node_modules/'));
  console.log(
    `[build-web] web/app.js  ${(info.size / 1024).toFixed(0)} KB（gzip ${(gzip / 1024).toFixed(0)} KB）  ` +
      `${inputs.length} 个源文件  ${Date.now() - started}ms`,
  );
  for (const file of inputs.sort()) console.log('  · ' + file);
} catch (error) {
  console.error('[build-web] 构建失败：' + (error?.message || error));
  if (error?.errors) {
    for (const item of error.errors) {
      console.error(`  ${item.location?.file || ''}:${item.location?.line || ''} ${item.text}`);
    }
  }
  process.exitCode = 1;
}
