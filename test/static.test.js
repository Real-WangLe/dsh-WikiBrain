// static.js 单元测试：GET/HEAD、content-type、越界 403、405、404、占位页。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';

import { createStaticHandler } from '../lib/host/static.js';

const REPO = path.resolve(import.meta.dirname, '..');
const TMP_ROOT = path.join(REPO, '.tmp-test');
const PREFIX = '/wiki-brain';
const tmpDirs = [];
const servers = [];

after(async () => {
  for (const server of servers) await new Promise((resolve) => server.close(resolve));
  for (const dir of tmpDirs) await fs.rm(dir, { recursive: true, force: true });
});

async function makeTmpDir(prefix = 'I1b-static-') {
  await fs.mkdir(TMP_ROOT, { recursive: true });
  const dir = await fs.mkdtemp(path.join(TMP_ROOT, prefix));
  tmpDirs.push(dir);
  return dir;
}

/** 起一个只挂静态处理器的 http 服务，返回基地址。 */
async function serve(webDir) {
  const handler = createStaticHandler({ webDir, prefix: PREFIX, logger: { warn() {}, error() {} } });
  const server = createServer(handler);
  servers.push(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return `http://127.0.0.1:${port}`;
}

/**
 * 造一份最小前端产物：`<tmp>/web/` 是 webDir，`<tmp>/secret.txt` 是越界测试用的
 * "机密"文件（在 webDir 的上一级，且仍在测试自己的临时目录里）。
 */
async function makeWebDir() {
  const base = await makeTmpDir();
  const dir = path.join(base, 'web');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(
    path.join(dir, 'index.html'),
    '<!doctype html><html lang="zh-CN"><head><title>星图</title></head><body>ok</body></html>',
  );
  await fs.writeFile(path.join(dir, 'app.js'), 'console.log("app")\n');
  await fs.writeFile(path.join(dir, 'styles.css'), 'body{}\n');
  await fs.writeFile(path.join(dir, 'data.json'), '{"a":1}\n');
  await fs.writeFile(path.join(dir, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  await fs.writeFile(path.join(dir, 'font.woff2'), Buffer.from([0, 1, 2, 3]));
  await fs.writeFile(path.join(dir, 'notes.txt'), 'hi\n');
  await fs.writeFile(path.join(dir, 'doc.md'), '# hi\n');
  await fs.writeFile(path.join(dir, 'pixel.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  await fs.writeFile(path.join(base, 'secret.txt'), 'top secret\n');
  return dir;
}

test('GET / → 200 index.html', async () => {
  const base = await serve(await makeWebDir());
  const response = await fetch(`${base}${PREFIX}/`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^text\/html/);
  assert.match(await response.text(), /<title>星图<\/title>/);
});

test('GET /index.html 与 / 等价', async () => {
  const base = await serve(await makeWebDir());
  const response = await fetch(`${base}${PREFIX}/index.html`);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /ok/);
});

test('GET /app.js → text/javascript', async () => {
  const base = await serve(await makeWebDir());
  const response = await fetch(`${base}${PREFIX}/app.js?v=1`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^text\/javascript/);
  assert.match(await response.text(), /console\.log/);
});

test('按扩展名给 content-type', async () => {
  const base = await serve(await makeWebDir());
  const cases = [
    ['styles.css', /^text\/css/],
    ['data.json', /^application\/json/],
    ['logo.svg', /^image\/svg\+xml/],
    ['font.woff2', /^font\/woff2/],
    ['notes.txt', /^text\/plain/],
    ['doc.md', /^text\/markdown/],
    ['pixel.png', /^image\/png/],
  ];
  for (const [file, expected] of cases) {
    const response = await fetch(`${base}${PREFIX}/${file}`);
    assert.equal(response.status, 200, file);
    assert.match(response.headers.get('content-type') ?? '', expected, file);
    await response.arrayBuffer();
  }
});

test('路径越界 → 403（编码后的 .. 也不允许）', async () => {
  const base = await serve(await makeWebDir());
  // 注意：WHATWG URL 会把 `/../`（含 %2e%2e）规范化掉，所以用编码的斜杠构造
  // 一个"解码后才越界"的路径，确保真的打到处理器里的越界分支。
  const response = await fetch(`${base}${PREFIX}/..%2fsecret.txt`);
  assert.equal(response.status, 403);
  const body = await response.text();
  assert.match(body, /forbidden/);
});

test('POST → 405 且带 allow', async () => {
  const base = await serve(await makeWebDir());
  const response = await fetch(`${base}${PREFIX}/app.js`, { method: 'POST', body: 'x' });
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('allow'), 'GET, HEAD');
  await response.text();
});

test('不存在的文件 → 404', async () => {
  const base = await serve(await makeWebDir());
  const missing = await fetch(`${base}${PREFIX}/nope.js`);
  assert.equal(missing.status, 404);
  await missing.text();
  const missingIndex = await fetch(`${base}${PREFIX}/sub/index.html`);
  assert.equal(missingIndex.status, 404);
  await missingIndex.text();
});

test('HEAD 只回头不带 body', async () => {
  const base = await serve(await makeWebDir());
  const response = await fetch(`${base}${PREFIX}/`, { method: 'HEAD' });
  assert.equal(response.status, 200);
  assert.ok(Number(response.headers.get('content-length')) > 0);
  assert.equal(await response.text(), '');
});

test('webDir 不存在时 / 返回中文占位页，其余路径 404', async () => {
  const base = await serve(path.join(await makeTmpDir(), 'not-built-yet'));
  const response = await fetch(`${base}${PREFIX}/`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^text\/html/);
  const html = await response.text();
  assert.match(html, /前端尚未构建/);
  assert.match(html, /web\/app\.js/);

  const other = await fetch(`${base}${PREFIX}/app.js`);
  assert.equal(other.status, 404);
  await other.text();
});
