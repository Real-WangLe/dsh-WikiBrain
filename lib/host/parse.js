/**
 * 原始资料 → 结构化文本。
 *
 * 支持：纯文本（.md/.txt/.csv/.json/.log，UTF-8 严格解码 → GBK 兜底）、
 *      .docx（mammoth → turndown + gfm）、.xlsx（每 sheet 一张 Markdown 表）、
 *      .pdf（按 y 聚行 + 按 x 间隙做列检测重建表）、图片（只返回 kind，
 *      视觉转写由 ingest 负责）。
 *
 * 设计约束（见 设计约定文档 §5.11）：
 * - 这里**不做** maxChars 截断，`meta.truncated` 只报告超限，截断由 `chunkText` 负责。
 * - 宿主包（@deepseek-ai/*）一律不 import；重依赖按需动态 import，避免插件启动变慢。
 * - 错误一律抛 Error，带 `err.code`。
 *
 * @module wiki-brain/host/parse
 */

import fs from 'node:fs/promises';
import path from 'node:path';

/** @typedef {'text'|'docx'|'xlsx'|'pdf'|'image'} ParseKind */

/**
 * @typedef {Object} ParseMeta
 * @property {number} [pages]     PDF 页数
 * @property {string[]} [sheets]  xlsx 工作表名
 * @property {number} [tables]    重建出的表格数
 * @property {boolean} [truncated] 是否超过 maxChars / maxRows（此处不截断正文）
 * @property {'utf-8'|'gbk'} [encoding] 文本文件的解码方式
 */

/**
 * @typedef {Object} ParseResult
 * @property {ParseKind} kind
 * @property {string} text
 * @property {string[]} warnings
 * @property {ParseMeta} meta
 */

export const PARSE_LIMITS = Object.freeze({
  maxFileBytes: 20 * 1024 * 1024,
  maxRows: 2000,
  maxChars: 60000,
});

/** @type {ReadonlyMap<string, ParseKind>} */
const KIND_BY_EXT = new Map([
  ['.md', 'text'],
  ['.txt', 'text'],
  ['.csv', 'text'],
  ['.json', 'text'],
  ['.log', 'text'],
  ['.docx', 'docx'],
  ['.xlsx', 'xlsx'],
  ['.pdf', 'pdf'],
  ['.png', 'image'],
  ['.jpg', 'image'],
  ['.jpeg', 'image'],
  ['.webp', 'image'],
  ['.gif', 'image'],
]);

/** Office 加密后的容器是 OLE/CFB（zip 则是普通 Office 文件）。 */
const CFB_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

/**
 * 扩展名 → 解析类别。
 * @param {string} ext 带点或不带点的扩展名
 * @returns {ParseKind|null}
 */
export function supportedKind(ext) {
  if (typeof ext !== 'string') return null;
  const lower = ext.trim().toLowerCase();
  if (!lower) return null;
  const dotted = lower.startsWith('.') ? lower : `.${lower}`;
  return KIND_BY_EXT.get(dotted) ?? null;
}

/**
 * @param {string} code
 * @param {string} message
 * @param {Record<string, unknown>} [extra]
 * @returns {Error & { code: string }}
 */
function fail(code, message, extra) {
  const err = /** @type {Error & { code: string }} */ (new Error(message));
  err.code = code;
  if (extra) Object.assign(err, extra);
  return err;
}

async function readBuffer(absPath) {
  try {
    return await fs.readFile(absPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') throw fail('WIKI_NOT_FOUND', `文件不存在：${absPath}`, { cause: err });
    throw fail('PARSE_CORRUPT', `文件读取失败：${absPath}（${err?.message || err}）`, { cause: err });
  }
}

/** @param {string} absPath @param {number} bytes */
async function readHead(absPath, bytes) {
  let handle;
  try {
    handle = await fs.open(absPath, 'r');
    const head = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(head, 0, bytes, 0);
    return head.subarray(0, bytesRead);
  } catch (err) {
    if (err && err.code === 'ENOENT') throw fail('WIKI_NOT_FOUND', `文件不存在：${absPath}`, { cause: err });
    throw fail('PARSE_CORRUPT', `文件读取失败：${absPath}（${err?.message || err}）`, { cause: err });
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
}

/**
 * 解析一份原始资料。
 * @param {string} absPath
 * @returns {Promise<ParseResult>}
 */
export async function parseFile(absPath) {
  if (typeof absPath !== 'string' || absPath.trim() === '') {
    throw fail('WIKI_NOT_FOUND', '没有给出文件路径');
  }
  const ext = path.extname(absPath);
  const kind = supportedKind(ext);
  if (!kind) {
    throw fail('PARSE_UNSUPPORTED', `不支持的资料类型：${ext || path.basename(absPath) || '(无扩展名)'}`, { ext });
  }

  /** @type {import('node:fs').Stats} */
  let stat;
  try {
    stat = await fs.stat(absPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') throw fail('WIKI_NOT_FOUND', `文件不存在：${absPath}`, { cause: err });
    if (err && (err.code === 'EACCES' || err.code === 'EPERM')) {
      throw fail('WIKI_BAD_PATH', `没有权限读取：${absPath}`, { cause: err });
    }
    throw fail('PARSE_CORRUPT', `无法访问文件：${absPath}（${err?.message || err}）`, { cause: err });
  }
  if (stat.isDirectory()) throw fail('PARSE_CORRUPT', `不是文件：${absPath}`);
  if (stat.size > PARSE_LIMITS.maxFileBytes) {
    throw fail(
      'PARSE_TOO_LARGE',
      `文件超过 ${Math.floor(PARSE_LIMITS.maxFileBytes / 1024 / 1024)}MB 上限：${absPath}`,
      { bytes: stat.size, limit: PARSE_LIMITS.maxFileBytes },
    );
  }
  if (stat.size === 0) throw fail('PARSE_EMPTY', `文件是空的：${absPath}`);

  switch (kind) {
    case 'text':
      return parseTextFile(absPath);
    case 'docx':
      return parseDocx(absPath);
    case 'xlsx':
      return parseXlsx(absPath);
    case 'pdf':
      return parsePdf(absPath);
    default:
      // 图片：这里不读图，视觉转写由 ingest 负责。
      return { kind: 'image', text: '', warnings: [], meta: {} };
  }
}

// ------------------------------------------------------------------ 纯文本

/**
 * @param {Buffer} buf
 * @returns {{ text: string, encoding: 'utf-8'|'gbk' }}
 */
function decodeTextBuffer(buf) {
  let text;
  let encoding;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    encoding = 'utf-8';
  } catch {
    text = new TextDecoder('gbk').decode(buf);
    encoding = 'gbk';
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  text = text.replace(/\r\n?/g, '\n');
  return { text, encoding };
}

/** @param {string} absPath @returns {Promise<ParseResult>} */
async function parseTextFile(absPath) {
  const buf = await readBuffer(absPath);
  const { text, encoding } = decodeTextBuffer(buf);
  if (text.trim() === '') throw fail('PARSE_EMPTY', '文件只有空白字符', { encoding });
  return {
    kind: 'text',
    text,
    warnings: [],
    meta: { encoding, truncated: text.length > PARSE_LIMITS.maxChars },
  };
}

// ------------------------------------------------------------------ docx

/**
 * mammoth 输出的表格没有 `<th>`，turndown-plugin-gfm 只转换"首行是表头"的表。
 * 把每张表首行的 td 提升为 th，保证表格能被转成 Markdown 表。
 * @param {string} html
 */
function promoteTableHeader(html) {
  return html.replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, (table) => {
    let promoted = false;
    return table.replace(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi, (row) => {
      if (promoted) return row;
      promoted = true;
      return row.replace(/<td\b/gi, '<th').replace(/<\/td>/gi, '</th>');
    });
  });
}

/** @param {any} node */
function insideTableCell(node) {
  let parent = node?.parentNode;
  while (parent) {
    if (parent.nodeName === 'TD' || parent.nodeName === 'TH') return true;
    parent = parent.parentNode;
  }
  return false;
}

/** 组装 turndown：gfm + 单元格内不换行（否则表格会被段落换行打散）。 */
function createTurndown(TurndownService, gfm) {
  const service = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*',
    strongDelimiter: '**',
    linkStyle: 'inlined',
  });
  service.use(gfm);
  service.addRule('cellParagraph', {
    filter: (node) => node.nodeName === 'P' && insideTableCell(node),
    replacement: (content) => content.replace(/\s*\n\s*/g, ' ').trim(),
  });
  service.addRule('cellList', {
    filter: (node) => (node.nodeName === 'UL' || node.nodeName === 'OL') && insideTableCell(node),
    replacement: (content) => content.replace(/\s*\n\s*/g, '; ').trim(),
  });
  service.addRule('cellBreak', {
    filter: (node) => node.nodeName === 'BR' && insideTableCell(node),
    replacement: () => '<br>',
  });
  return service;
}

/** 归一 Markdown：CRLF→LF、行尾空白、3 个以上空行压成 2 个。 */
function normalizeMarkdown(markdown) {
  return markdown
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+/, '')
    .replace(/\n+$/, '\n');
}

/** @param {string} absPath @returns {Promise<ParseResult>} */
async function parseDocx(absPath) {
  const head = await readHead(absPath, CFB_MAGIC.length);
  if (head.length === CFB_MAGIC.length && head.equals(CFB_MAGIC)) {
    throw fail('PARSE_ENCRYPTED', 'docx 已加密（OLE 容器），需要先解除密码保护');
  }

  const [{ default: mammoth }, { default: TurndownService }, { gfm }] = await Promise.all([
    import('mammoth'),
    import('turndown'),
    import('turndown-plugin-gfm'),
  ]);

  let html;
  try {
    ({ value: html } = await mammoth.convertToHtml({ path: absPath }));
  } catch (err) {
    throw fail('PARSE_CORRUPT', `docx 无法解析：${err?.message || err}`, { cause: err });
  }

  let markdown;
  try {
    markdown = normalizeMarkdown(createTurndown(TurndownService, gfm).turndown(promoteTableHeader(html ?? '')));
  } catch (err) {
    throw fail('PARSE_CORRUPT', `docx 转 Markdown 失败：${err?.message || err}`, { cause: err });
  }

  if (markdown.trim() === '') throw fail('PARSE_EMPTY', 'docx 没有可提取的文本');
  return {
    kind: 'docx',
    text: markdown,
    warnings: [],
    meta: { truncated: markdown.length > PARSE_LIMITS.maxChars },
  };
}

// ------------------------------------------------------------------ xlsx

/** Markdown 表格单元格：转义竖线、换行变 <br>。 */
function markdownCell(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/\r\n?/g, '\n')
    .replace(/\n/g, '<br>')
    .replace(/\|/g, '\\|')
    .trim();
}

/**
 * @param {any[][]} rows
 * @returns {string}
 */
function rowsToMarkdownTable(rows) {
  const columns = rows.reduce((max, row) => Math.max(max, row.length), 0);
  /** @param {any[]} row */
  const render = (row) => {
    const cells = [];
    for (let i = 0; i < columns; i++) cells.push(markdownCell(row[i]));
    return `| ${cells.join(' | ')} |`;
  };
  const lines = [render(rows[0]), `| ${new Array(columns).fill('---').join(' | ')} |`];
  for (let i = 1; i < rows.length; i++) lines.push(render(rows[i]));
  return lines.join('\n');
}

/** @param {string} absPath @returns {Promise<ParseResult>} */
async function parseXlsx(absPath) {
  const head = await readHead(absPath, CFB_MAGIC.length);
  if (head.length === CFB_MAGIC.length && head.equals(CFB_MAGIC)) {
    throw fail('PARSE_ENCRYPTED', 'xlsx 已加密（OLE 容器），需要先解除密码保护');
  }

  const { default: XLSX } = await import('xlsx');
  /** @type {any} */
  let workbook;
  try {
    workbook = XLSX.readFile(absPath);
  } catch (err) {
    throw fail('PARSE_CORRUPT', `xlsx 无法解析：${err?.message || err}`, { cause: err });
  }

  const sheetNames = Array.isArray(workbook?.SheetNames) ? workbook.SheetNames : [];
  if (sheetNames.length === 0) throw fail('PARSE_CORRUPT', 'xlsx 里没有工作表');

  const warnings = [];
  const sections = [];
  let truncated = false;
  let tableCount = 0;
  let dataRows = 0;

  for (const name of sheetNames) {
    const sheet = workbook.Sheets?.[name];
    /** @type {any[][]} */
    let rows = [];
    if (sheet) {
      try {
        rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '', blankrows: false });
      } catch (err) {
        warnings.push(`sheet ${name} 读取失败：${err?.message || err}`);
        continue;
      }
    }
    if (!Array.isArray(rows) || rows.length === 0) continue;

    // 整行都是空的（只有格式没有内容）不进表格
    rows = rows.filter((row) => Array.isArray(row) && row.some((cell) => String(cell ?? '').trim() !== ''));
    if (rows.length === 0) continue;

    if (rows.length > PARSE_LIMITS.maxRows) {
      rows = rows.slice(0, PARSE_LIMITS.maxRows);
      truncated = true;
      warnings.push(`sheet ${name} 超过 ${PARSE_LIMITS.maxRows} 行，已截断`);
    }

    dataRows += rows.length;
    tableCount += 1;
    sections.push(`## ${name}\n\n${rowsToMarkdownTable(rows)}`);
  }

  if (dataRows === 0) throw fail('PARSE_EMPTY', 'xlsx 里没有可提取的数据');
  const text = sections.join('\n\n');
  return {
    kind: 'xlsx',
    text,
    warnings,
    meta: { sheets: sheetNames.slice(), tables: tableCount, truncated: truncated || text.length > PARSE_LIMITS.maxChars },
  };
}

// ------------------------------------------------------------------ pdf

const CJK_RE = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/;

/** 估算一个字符的平均宽度（em）：中文全宽，拉丁半宽。 */
function averageCharWidth(size, text) {
  return CJK_RE.test(text) ? size : size * 0.5;
}

/**
 * 把一页的文本 item 按 y 聚成行（容差 = 半个字号），行内按 x 排序。
 * @param {{str:string,x:number,y:number,size:number,width:number}[]} items
 */
function groupLines(items) {
  const sorted = items.slice().sort((a, b) => (b.y - a.y) || (a.x - b.x));
  /** @type {{y:number,size:number,items:any[]}[]} */
  const lines = [];
  for (const item of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - item.y) <= Math.max(2, Math.max(last.size, item.size) / 2)) {
      last.items.push(item);
      last.size = Math.max(last.size, item.size);
    } else {
      lines.push({ y: item.y, size: item.size, items: [item] });
    }
  }
  for (const line of lines) line.items.sort((a, b) => a.x - b.x);
  return lines;
}

/**
 * 行内按 x 间隙切列：间隙 > 1.5 个字符宽视为列分隔。
 * @param {{y:number,size:number,items:any[]}} line
 * @returns {{text:string,x:number}[]}
 */
function lineCells(line) {
  /** @type {{text:string,x:number,end:number,last:any}[]} */
  const cells = [];
  for (const item of line.items) {
    const current = cells[cells.length - 1];
    if (!current) {
      cells.push({ text: item.str, x: item.x, end: item.x + item.width, last: item });
      continue;
    }
    const gap = item.x - current.end;
    const charWidth = Math.max(averageCharWidth(current.last.size, current.last.str), averageCharWidth(item.size, item.str));
    if (gap > charWidth * 1.5) {
      cells.push({ text: item.str, x: item.x, end: item.x + item.width, last: item });
      continue;
    }
    const needsSpace = gap > charWidth * 0.25 && !/\s$/.test(current.text) && !/^\s/.test(item.str);
    current.text += (needsSpace ? ' ' : '') + item.str;
    current.end = Math.max(current.end, item.x + item.width);
    current.last = item;
  }
  const out = [];
  for (const cell of cells) {
    const text = cell.text.replace(/\s+/g, ' ').trim();
    if (text !== '') out.push({ text, x: cell.x });
  }
  return out;
}

/**
 * 连续多列行 → 是否能重建成一张表（列数一致，且各列起点 x 不漂移）。
 * @param {{text:string,x:number}[][]} rows
 */
function columnsAligned(rows, maxSize) {
  const width = rows[0].length;
  if (rows.some((row) => row.length !== width)) return false;
  const tolerance = Math.max(8, maxSize * 1.5);
  for (const row of rows) {
    for (let i = 0; i < width; i++) {
      if (Math.abs(row[i].x - rows[0][i].x) > tolerance) return false;
    }
  }
  return true;
}

/** @param {{text:string,x:number}[][]} rows */
function renderMarkdownTable(rows) {
  const width = rows[0].length;
  const escape = (text) => text.replace(/\|/g, '\\|');
  const render = (row) => {
    const cells = [];
    for (let i = 0; i < width; i++) cells.push(escape(row[i]?.text ?? ''));
    return `| ${cells.join(' | ')} |`;
  };
  const lines = [render(rows[0]), `| ${new Array(width).fill('---').join(' | ')} |`];
  for (let i = 1; i < rows.length; i++) lines.push(render(rows[i]));
  return lines;
}

/** 重建不了的表：把原文按行用 " | " 连接，保留成引用块，让人看得见。 */
function renderAmbiguousTable(rows) {
  return `> 疑似表格：${rows.map((row) => row.map((cell) => cell.text).join(' | ')).join(' | ')}`;
}

/**
 * 估计正文行距：取出现次数最多的行间距（并列取较小值），避免把段落间距当成行距。
 * @param {number[]} gaps
 * @returns {number|null}
 */
function typicalLineHeight(gaps) {
  if (gaps.length === 0) return null;
  /** @type {Map<number, number>} */
  const counts = new Map();
  for (const gap of gaps) {
    const key = Math.round(gap * 2) / 2;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let best = null;
  let bestCount = 0;
  for (const [key, count] of counts) {
    if (count > bestCount || (count === bestCount && best !== null && key < best)) {
      best = key;
      bestCount = count;
    }
  }
  return best;
}

/**
 * @param {ReturnType<typeof groupLines>} lines
 * @param {number} pageNo
 * @param {string[]} warnings
 * @param {{tables:number}} stats
 * @returns {string}
 */
function renderPage(lines, pageNo, warnings, stats) {
  if (lines.length === 0) return '';

  /** @type {number[]} */
  const gaps = [];
  for (let i = 1; i < lines.length; i++) {
    const gap = lines[i - 1].y - lines[i].y;
    if (gap > 0.5) gaps.push(gap);
  }
  const lineHeight = typicalLineHeight(gaps) ?? Math.max(12, lines[0].size * 1.2);
  const paragraphGap = lineHeight * 1.6;
  const cellsOfLine = lines.map(lineCells);

  /** @type {string[]} */
  const out = [];
  let previousY = null;
  let i = 0;
  while (i < lines.length) {
    const cells = cellsOfLine[i];
    if (cells.length >= 2) {
      let j = i + 1;
      while (j < lines.length && cellsOfLine[j].length >= 2) j += 1;
      if (j - i >= 2) {
        if (previousY !== null && previousY - lines[i].y > paragraphGap) out.push('');
        const run = cellsOfLine.slice(i, j);
        let maxSize = 0;
        for (let k = i; k < j; k++) maxSize = Math.max(maxSize, lines[k].size);
        if (columnsAligned(run, maxSize)) {
          out.push(...renderMarkdownTable(run));
          stats.tables += 1;
        } else {
          out.push(renderAmbiguousTable(run));
          warnings.push(`第 ${pageNo} 页有疑似表格未能重建`);
        }
        previousY = lines[j - 1].y;
        i = j;
        continue;
      }
    }
    if (previousY !== null && previousY - lines[i].y > paragraphGap) out.push('');
    out.push(cells.length >= 2 ? cells.map((cell) => cell.text).join('  ') : (cells[0]?.text ?? ''));
    previousY = lines[i].y;
    i += 1;
  }

  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** 在字节尾部找 /Encrypt（有些 PDF 的结构坏到 pdfjs 直接报 InvalidPDF，但确实加了密）。 */
function looksEncrypted(buffer) {
  const tail = buffer.subarray(Math.max(0, buffer.length - 4096));
  return tail.toString('latin1').includes('/Encrypt');
}

/**
 * @param {any} err
 * @param {Buffer} buffer
 * @returns {Error}
 */
function mapPdfError(err, buffer) {
  const name = err?.name;
  const code = err?.code;
  if (name === 'PasswordException' || code === 1 || code === 2) {
    return fail('PARSE_ENCRYPTED', 'PDF 已加密，需要密码才能打开', { cause: err });
  }
  if (looksEncrypted(buffer)) {
    return fail('PARSE_ENCRYPTED', 'PDF 已加密，需要密码才能打开', { cause: err });
  }
  return fail('PARSE_CORRUPT', `PDF 无法解析：${err?.message || err}`, { cause: err });
}

/** @param {string} absPath @returns {Promise<ParseResult>} */
async function parsePdf(absPath) {
  const buffer = await readBuffer(absPath);
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');

  const loadingTask = getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
    isEvalSupported: false,
    verbosity: 0,
  });

  /** @type {any} */
  let doc;
  try {
    doc = await loadingTask.promise;
  } catch (err) {
    await loadingTask.destroy().catch(() => {});
    throw mapPdfError(err, buffer);
  }

  try {
    const pages = [];
    let totalChars = 0;
    for (let pageNo = 1; pageNo <= doc.numPages; pageNo++) {
      const page = await doc.getPage(pageNo);
      const content = await page.getTextContent();
      /** @type {{str:string,x:number,y:number,size:number,width:number}[]} */
      const items = [];
      for (const raw of content.items ?? []) {
        if (!raw || typeof raw.str !== 'string' || raw.str.trim() === '') continue;
        const transform = raw.transform;
        if (!Array.isArray(transform) || transform.length < 6) continue;
        const size = Math.hypot(transform[2], transform[3]) || Math.abs(transform[3]) || Math.abs(transform[0]) || 12;
        const width = Number.isFinite(raw.width) && raw.width > 0 ? raw.width : raw.str.length * averageCharWidth(size, raw.str);
        items.push({ str: raw.str, x: transform[4], y: transform[5], size, width });
        totalChars += raw.str.trim().length;
      }
      pages.push({ pageNo, items });
      page.cleanup?.();
    }

    if (totalChars < 10) {
      throw fail('PARSE_SCANNED_PDF', 'PDF 没有文字层（可能是扫描件），暂不支持 OCR');
    }

    const warnings = [];
    const stats = { tables: 0 };
    const rendered = pages.map(({ pageNo, items }) => {
      if (items.length === 0) return '';
      return renderPage(groupLines(items), pageNo, warnings, stats);
    });

    const text = rendered.filter((part) => part !== '').join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
    if (text === '') throw fail('PARSE_EMPTY', 'PDF 没有可提取的文本');

    return {
      kind: 'pdf',
      text,
      warnings,
      meta: {
        pages: doc.numPages,
        tables: stats.tables,
        truncated: text.length > PARSE_LIMITS.maxChars,
      },
    };
  } catch (err) {
    // 自己抛的（带 code）原样放行；pdfjs 在取页/取文本时抛的归为损坏
    if (err && typeof err.code === 'string') throw err;
    throw fail('PARSE_CORRUPT', `PDF 内容无法解析：${err?.message || err}`, { cause: err });
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}

// ------------------------------------------------------------------ 分块

const HEADING_RE = /^#{1,6}[ \t]+\S/;

/**
 * 按 `#` 标题切段（每段以自己的标题行开头；首个标题之前的前言单独成段）。
 * @param {string} text
 * @returns {string[]}
 */
function splitByHeadings(text) {
  const lines = text.split('\n');
  /** @type {string[]} */
  const sections = [];
  let current = [];
  for (const line of lines) {
    if (HEADING_RE.test(line) && current.join('\n').trim() !== '') {
      sections.push(current.join('\n'));
      current = [];
    }
    current.push(line);
  }
  if (current.join('\n').trim() !== '') sections.push(current.join('\n'));
  return sections;
}

/**
 * 把正文按空行切成段落，超长段落再按行切（单行永远整行保留）。
 * 第一段受 `firstLimit` 约束（给标题行留位置），其后用 `limit`。
 * @param {string} body
 * @param {number} firstLimit
 * @param {number} limit
 * @returns {string[]}
 */
function splitBody(body, firstLimit, limit) {
  /** @type {string[]} */
  const pieces = [];
  let cap = Math.max(1, firstLimit);
  const paragraphs = body.split(/\n{2,}/).map((paragraph) => paragraph.trim()).filter(Boolean);
  for (const paragraph of paragraphs) {
    if (paragraph.length <= cap) {
      pieces.push(paragraph);
      cap = limit;
      continue;
    }
    // 按行切；单行仍超长时整行保留（宁可超限也不切断一行）
    let buffer = '';
    const flush = () => {
      if (buffer !== '') {
        pieces.push(buffer);
        buffer = '';
        cap = limit;
      }
    };
    for (const line of paragraph.split('\n')) {
      if (buffer === '') {
        buffer = line;
      } else if (buffer.length + 1 + line.length <= cap) {
        buffer = `${buffer}\n${line}`;
      } else {
        flush();
        buffer = line;
      }
    }
    flush();
  }
  return pieces;
}

/**
 * 超长小节：按空行切，仍超长再按行切。标题行永远和第一段待在一起。
 * @param {string} section
 * @param {number} maxChars
 * @returns {string[]}
 */
function splitOversizedSection(section, maxChars) {
  const lines = section.split('\n');
  const hasHeading = HEADING_RE.test(lines[0] ?? '');
  const heading = hasHeading ? lines[0] : '';
  const body = (hasHeading ? lines.slice(1).join('\n') : section).replace(/^\n+/, '');
  if (body.trim() === '') return heading ? [heading] : [];

  const budget = heading ? maxChars - heading.length - 2 : maxChars;
  const pieces = splitBody(body, budget, maxChars);
  if (heading && pieces.length > 0) {
    const merged = `${heading}\n\n${pieces[0]}`;
    if (merged.length <= maxChars) pieces[0] = merged;
    else pieces.unshift(heading);
  }
  return pieces;
}

/**
 * 贪心装箱：块与块之间用 `separator` 连接，长度不超过 maxChars。
 * @param {string[]} pieces
 * @param {string} separator
 * @param {number} maxChars
 * @returns {string[]}
 */
function packPieces(pieces, separator, maxChars) {
  /** @type {string[]} */
  const out = [];
  let current = '';
  for (const piece of pieces) {
    const pieceText = piece.trim();
    if (pieceText === '') continue;
    if (current === '') {
      current = pieceText;
      continue;
    }
    const candidate = `${current}${separator}${pieceText}`;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      out.push(current);
      current = pieceText;
    }
  }
  if (current !== '') out.push(current);
  return out;
}

/**
 * 把长文切成不超过 maxChars 的块，供 ingest 分段送模型。
 *
 * 优先级：`#` 标题边界 → 空行（段落）→ 行；**绝不切断一行**
 * （单行本身超过 maxChars 时整行保留，此时该块会超限）。
 *
 * @param {string} text
 * @param {{ maxChars?: number }} [options]
 * @returns {string[]}
 */
export function chunkText(text, { maxChars = PARSE_LIMITS.maxChars } = {}) {
  if (typeof text !== 'string') return [];
  const limit = Number.isFinite(maxChars) && maxChars >= 1 ? Math.floor(maxChars) : PARSE_LIMITS.maxChars;

  const normalized = text.replace(/\r\n?/g, '\n');
  if (normalized.trim() === '') return [];

  /** @type {string[]} */
  const pieces = [];
  for (const section of splitByHeadings(normalized)) {
    const trimmed = section.trim();
    if (trimmed === '') continue;
    if (trimmed.length <= limit) pieces.push(trimmed);
    else pieces.push(...splitOversizedSection(trimmed, limit));
  }

  return packPieces(pieces, '\n\n', limit);
}
