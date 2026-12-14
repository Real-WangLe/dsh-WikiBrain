// Markdown 正文渲染：marked + DOMPurify 白名单。
// 安全边界（约定 §7）：
//   - 原始 HTML 一律丢弃（marked 的 html token 渲染为空）
//   - DOMPurify 只允许白名单标签/属性，禁 script / style / iframe / on*
//   - 链接协议只允许 http: / https: 与相对路径（javascript:/data:/mailto: 等去掉 href）
//   - 相对图片（raw/… 或 ../raw/…）改写成 /api/wiki-brain/asset?path=<相对知识库根>
//   - 脚注 [^id] 渲染成可点的出处，跳转到 sources 列表

import { marked } from 'marked';
import DOMPurify from 'dompurify';

marked.use({
  gfm: true,
  breaks: false,
  renderer: {
    // 正文里的原始 HTML 不作为 HTML 渲染，也不显示源码。
    html() {
      return '';
    },
  },
});

const ALLOWED_TAGS = [
  'a', 'p', 'br', 'strong', 'em', 'del', 's', 'code', 'pre', 'blockquote',
  'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  'img', 'sup', 'sub', 'span', 'div',
];

const ALLOWED_ATTR = ['href', 'title', 'src', 'alt', 'class', 'id', 'colspan', 'rowspan', 'align', 'start'];

const FORBID_TAGS = [
  'script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button',
  'textarea', 'select', 'option', 'link', 'meta', 'base', 'svg', 'math', 'template',
];

const SAFE_SCHEME = /^(https?:|mailto:)/i;
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** 是否是可以保留的链接协议：http(s) 或相对路径。 */
export function isSafeHref(href) {
  const value = String(href || '').trim();
  if (!value) return false;
  if (value.startsWith('//')) return false;
  if (HAS_SCHEME.test(value)) return /^https?:/i.test(value);
  return true;
}

/** 相对 `basePath` 解析链接/图片路径，返回相对知识库根的 POSIX 路径。 */
export function resolveRelative(basePath, href) {
  const clean = String(href || '').split('#')[0].split('?')[0].trim();
  if (!clean) return null;
  if (HAS_SCHEME.test(clean) || clean.startsWith('//')) return null;
  const baseDir = String(basePath || '').split('/').slice(0, -1);
  const rawParts = clean.startsWith('/') ? clean.slice(1).split('/') : [...baseDir, ...clean.split('/')];
  const out = [];
  for (const part of rawParts) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

export function pathToPageId(path) {
  if (!path) return null;
  if (!path.endsWith('.md')) return null;
  return path.slice(0, -3);
}

function stripFootnoteDefinitions(body) {
  return String(body || '').replace(/^\[\^[^\]\s]+\]:.*$/gm, '');
}

function decorateFootnotes(root, footnotes) {
  const ids = Object.keys(footnotes || {});
  if (!ids.length) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (parent.closest('code, pre, a, sup.fn')) return NodeFilter.FILTER_REJECT;
      return /\[\^[^\]\s]+\]/.test(node.nodeValue || '') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  const textNodes = [];
  while (walker.nextNode()) textNodes.push(walker.currentNode);
  for (const textNode of textNodes) {
    const text = textNode.nodeValue || '';
    const fragment = document.createDocumentFragment();
    const re = /\[\^([^\]\s]+)\]/g;
    let last = 0;
    let match;
    while ((match = re.exec(text))) {
      if (match.index > last) fragment.append(document.createTextNode(text.slice(last, match.index)));
      const id = match[1];
      const index = ids.indexOf(id);
      if (index < 0) {
        fragment.append(document.createTextNode(match[0]));
      } else {
        const sup = document.createElement('sup');
        sup.className = 'fn';
        const anchor = document.createElement('a');
        anchor.href = '#source-' + id;
        anchor.dataset.footnote = id;
        anchor.textContent = String(index + 1);
        anchor.title = footnotes[id] || id;
        anchor.setAttribute('aria-label', `出处 ${index + 1}：${footnotes[id] || id}`);
        sup.append(anchor);
        fragment.append(sup);
      }
      last = match.index + match[0].length;
    }
    if (last < text.length) fragment.append(document.createTextNode(text.slice(last)));
    textNode.replaceWith(fragment);
  }
}

/**
 * 渲染一页 Markdown 正文。
 * @param {string} body
 * @param {Object} opts
 * @param {string} [opts.pagePath]  页面相对路径（解析相对链接/图片）
 * @param {Record<string,string>} [opts.footnotes]
 * @param {(relPath: string) => string} [opts.assetUrl]
 * @param {(id: string) => boolean} [opts.isKnownPage]
 * @returns {{ fragment: DocumentFragment, removedLinks: number, internalLinks: number }}
 */
export function renderMarkdown(body, opts = {}) {
  const {
    pagePath = '',
    footnotes = {},
    assetUrl = (path) => '/api/wiki-brain/asset?path=' + encodeURIComponent(path),
    isKnownPage = () => false,
  } = opts;

  const source = stripFootnoteDefinitions(body);
  const parsed = marked.parse(source, { async: false, gfm: true });
  const safe = DOMPurify.sanitize(String(parsed), {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    FORBID_TAGS,
    FORBID_ATTR: ['style', 'srcset', 'formaction', 'xlink:href', 'action'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    KEEP_CONTENT: true,
  });

  const template = document.createElement('template');
  template.innerHTML = safe;
  const fragment = template.content;

  let removedLinks = 0;
  let internalLinks = 0;

  for (const image of [...fragment.querySelectorAll('img')]) {
    const src = image.getAttribute('src') || '';
    if (/^https?:/i.test(src) || /^data:image\//i.test(src)) continue;
    const resolved = resolveRelative(pagePath, src);
    if (resolved && /^raw\//.test(resolved) && /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(resolved)) {
      image.setAttribute('src', assetUrl(resolved));
      image.setAttribute('loading', 'lazy');
      image.dataset.assetPath = resolved;
    }
  }

  for (const anchor of [...fragment.querySelectorAll('a[href]')]) {
    const href = anchor.getAttribute('href') || '';
    if (href.startsWith('#')) {
      anchor.dataset.anchor = href.slice(1);
      continue;
    }
    if (!isSafeHref(href)) {
      anchor.removeAttribute('href');
      anchor.removeAttribute('target');
      anchor.classList.add('link-removed');
      anchor.setAttribute('role', 'text');
      anchor.title = '这个链接的协议不在白名单里，已禁用';
      removedLinks += 1;
      continue;
    }
    if (/^https?:/i.test(href)) {
      anchor.setAttribute('target', '_blank');
      anchor.setAttribute('rel', 'noopener noreferrer');
      anchor.dataset.external = 'true';
      continue;
    }
    if (SAFE_SCHEME.test(href)) {
      anchor.removeAttribute('href');
      anchor.classList.add('link-removed');
      removedLinks += 1;
      continue;
    }
    const resolved = resolveRelative(pagePath, href);
    const id = pathToPageId(resolved);
    if (id) {
      anchor.dataset.pageId = id;
      if (isKnownPage(id)) {
        anchor.classList.add('internal-link');
        internalLinks += 1;
      } else {
        anchor.classList.add('link-broken');
        anchor.title = '页面不存在：' + id;
      }
    }
  }

  decorateFootnotes(fragment, footnotes);
  return { fragment, removedLinks, internalLinks };
}

/** 供详情页把渲染结果挂到容器上。 */
export function renderInto(container, body, opts) {
  const result = renderMarkdown(body, opts);
  container.replaceChildren(result.fragment);
  return result;
}
