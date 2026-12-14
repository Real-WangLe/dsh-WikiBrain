// `/wiki-brain` 静态前缀的 node:http 处理器。
//
// 背景（DSH 接口笔记 2.2）：`dsh-host-webserver` 只做路由分发，
// **不提供任何文件服务**，所以插件要自己读盘。这里只放只读前端文件，
// 不做鉴权（设计文档 §4.3；DSH 默认只绑回环地址）。
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';

const NOOP_LOGGER = Object.freeze({ info() {}, warn() {}, error() {} });

/** 扩展名 → content-type（约定 §7 需要的前端资源）。 */
const MIME = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
});

/** `web/` 还没构建时给浏览器看的占位页。 */
const PLACEHOLDER_HTML = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>知识星图 · 前端未就绪</title>
<style>body{font:14px/1.7 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;
margin:0;background:#0b0c0f;color:#e8e6e1;display:grid;place-items:center;min-height:100vh}
main{max-width:34rem;padding:2rem}code{background:#1d1d20;padding:.15em .4em;border-radius:4px}
h1{font-size:1.1rem;margin:0 0 .8rem}p{margin:.5rem 0;color:#8e8c87}</style></head>
<body><main><h1>知识星图 · 前端尚未构建</h1>
<p>宿主的静态路由已经就位，但插件包里的 <code>web/</code> 还没有构建产物。</p>
<p>缺的是 <code>web/index.html</code> 与 <code>web/app.js</code>（<code>npm run build:web</code>）。</p>
<p>本页由插件内置的占位页返回，前端产物就绪后不会再出现。</p>
</main></body></html>
`;

/** @param {unknown} logger */
function normalizeLogger(logger) {
  if (!logger || typeof logger !== 'object') return NOOP_LOGGER;
  const noop = () => {};
  return {
    info: typeof logger.info === 'function' ? logger.info.bind(logger) : noop,
    warn: typeof logger.warn === 'function' ? logger.warn.bind(logger) : noop,
    error: typeof logger.error === 'function' ? logger.error.bind(logger) : noop,
  };
}

/** @param {unknown} err @returns {string} */
function messageOf(err) {
  return String(err && err.message ? err.message : err);
}

/** @param {import('node:http').ServerResponse} res */
function sendText(res, status, text, headers = {}) {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', ...headers });
  res.end(text);
}

/**
 * 创建静态文件处理器。
 *
 * @param {{ webDir: string, prefix: string, logger?: { info?: Function, warn?: Function, error?: Function } }} deps
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => void}
 */
export function createStaticHandler({ webDir, prefix, logger } = /** @type {any} */ ({})) {
  const log = normalizeLogger(logger);
  const webRoot = typeof webDir === 'string' && webDir.trim() !== '' ? path.resolve(webDir) : '';
  const prefixSafe = typeof prefix === 'string' ? prefix.replace(/\/+$/, '') : '';

  return function handleStatic(req, res) {
    void (async () => {
      try {
        const method = String(req.method ?? 'GET').toUpperCase();
        if (method !== 'GET' && method !== 'HEAD') {
          sendText(res, 405, 'method not allowed', { allow: 'GET, HEAD' });
          return;
        }

        const url = new URL(req.url ?? '/', 'http://dsh.invalid');
        let rel = url.pathname;
        if (prefixSafe !== '' && rel.startsWith(prefixSafe)) rel = rel.slice(prefixSafe.length);
        if (rel === '' || rel === '/') rel = '/index.html';

        let decoded;
        try {
          decoded = decodeURIComponent(rel);
        } catch {
          sendText(res, 400, 'bad path');
          return;
        }

        const relative = decoded.replace(/^\/+/, '');
        const abs = path.resolve(webRoot, relative);
        if (webRoot === '' || (abs !== webRoot && !abs.startsWith(webRoot + path.sep))) {
          sendText(res, 403, 'forbidden');
          return;
        }

        const info = await stat(abs).catch(() => null);
        if (info === null || !info.isFile()) {
          // web/ 还没构建：`/` 给一个说明页（其余路径照旧 404）。
          const isIndex = decoded === '/index.html' || decoded === '/';
          if (isIndex) {
            const webDirExists = webRoot !== '' && (await stat(webRoot).catch(() => null))?.isDirectory() === true;
            if (!webDirExists) {
              res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store' });
              res.end(method === 'HEAD' ? undefined : PLACEHOLDER_HTML);
              return;
            }
          }
          sendText(res, 404, 'not found');
          return;
        }

        res.writeHead(200, {
          'content-type': MIME[path.extname(abs).toLowerCase()] ?? 'application/octet-stream',
          'content-length': String(info.size),
          // 开发期热更新靠它：浏览器别缓存插件前端。
          'cache-control': 'no-store',
        });
        if (method === 'HEAD') {
          res.end();
          return;
        }

        const stream = createReadStream(abs);
        stream.on('error', (err) => {
          log.warn('静态文件读取失败', { file: abs, message: messageOf(err) });
          try {
            res.destroy();
          } catch {
            /* 连接已断 */
          }
        });
        stream.pipe(res);
      } catch (err) {
        log.error('静态路由处理异常', { message: messageOf(err) });
        try {
          sendText(res, 500, 'internal error');
        } catch {
          /* 头已发出 */
        }
      }
    })();
  };
}
