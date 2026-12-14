// 历史版本的行级 diff（自己实现 LCS，不引库）与版本时间格式化。
//
// 只做纯函数 + 一个渲染函数：页面操作面板（page-actions.js）负责取数与交互，
// 这里不碰网络、不读全局状态。

import { el } from './util.js';

/** 历史版本时间戳是 `YYYYMMDDTHHmmssSSSZ`（UTC，可直接字典序排序）。 */
const VERSION_AT = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z$/;

/**
 * 把历史版本 `at` 格式化成 `YYYY-MM-DD HH:mm:ss`（本地时区）。
 * 不是契约格式时退回 `formatAt` 能处理的原始值。
 * @param {string} at
 * @returns {string}
 */
export function formatVersionAt(at) {
  const value = String(at || '');
  const match = VERSION_AT.exec(value);
  if (!match) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value || '—';
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
      date.getHours(),
    )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }
  const [, year, month, day, hour, minute, second, ms] = match;
  const date = new Date(
    Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second), Number(ms)),
  );
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}:${pad(date.getSeconds())}`;
}

/** 去掉正文前的 YAML frontmatter（历史版本存的是整份文件文本）。 */
export function stripFrontmatter(text) {
  const value = String(text ?? '').replace(/\r\n?/g, '\n');
  if (!value.startsWith('---\n')) return value;
  const end = value.indexOf('\n---\n', 4);
  if (end < 0) return value;
  return value.slice(end + '\n---\n'.length);
}

/** @param {string} text @returns {string[]} */
export function splitLines(text) {
  const value = String(text ?? '').replace(/\r\n?/g, '\n');
  if (value === '') return [];
  const lines = value.split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/**
 * 行级 diff（LCS）。返回行序与目标文本一致的 `[{ type:'same'|'del'|'add', text }]`，
 * 其中 `del` 是旧文本独有、`add` 是新文本独有。
 * @param {string} before
 * @param {string} after
 * @returns {{ type:'same'|'del'|'add', text:string }[]}
 */
export function diffLines(before, after) {
  const a = splitLines(before);
  const b = splitLines(after);
  if (!a.length && !b.length) return [];
  if (!a.length) return b.map((text) => ({ type: 'add', text }));
  if (!b.length) return a.map((text) => ({ type: 'del', text }));

  // 超大页面不做 O(n·m) 矩阵：退化成整体删 + 整体增，仍然能看出差异。
  if (a.length * b.length > 4_000_000) {
    return [...a.map((text) => ({ type: 'del', text })), ...b.map((text) => ({ type: 'add', text }))];
  }

  const n = a.length;
  const m = b.length;
  const width = m + 1;
  const table = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        a[i] === b[j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }

  const rows = [];
  const push = (type, text) => rows.push({ type, text });
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      push('same', a[i]);
      i += 1;
      j += 1;
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      push('del', a[i]);
      i += 1;
    } else {
      push('add', b[j]);
      j += 1;
    }
  }
  while (i < n) {
    push('del', a[i]);
    i += 1;
  }
  while (j < m) {
    push('add', b[j]);
    j += 1;
  }
  return rows;
}

/** @param {{type:string}[]} rows */
export function diffSummary(rows) {
  let removed = 0;
  let added = 0;
  for (const row of rows) {
    if (row.type === 'del') removed += 1;
    else if (row.type === 'add') added += 1;
  }
  return { removed, added };
}

const MAX_RENDERED_ROWS = 1200;

/**
 * 把 diff 渲染进容器。使用 textContent 写每一行（正文来自页面文件，不经过 HTML 解析）。
 * @param {HTMLElement} container
 * @param {{type:'same'|'del'|'add', text:string}[]} rows
 * @param {{fromLabel?:string, toLabel?:string, onRollback?: (() => void)|null}} [options]
 */
export function renderDiff(container, rows, { fromLabel = '当前正文', toLabel = '历史版本', onRollback = null } = {}) {
  container.replaceChildren();
  const summary = diffSummary(rows);

  const head = el('div', 'diff-head');
  const meta = el('span', 'diff-meta', `${fromLabel} → ${toLabel}`);
  meta.title = meta.textContent;
  head.append(meta);
  head.append(el('span', 'diff-stat', `删 ${summary.removed} 行 / 增 ${summary.added} 行`));
  container.append(head);

  const body = el('div', 'diff-body');
  const visible =
    rows.length > MAX_RENDERED_ROWS
      ? [...rows.slice(0, MAX_RENDERED_ROWS / 2), { type: 'skip', text: `… 省略 ${rows.length - MAX_RENDERED_ROWS} 行 …` }, ...rows.slice(-MAX_RENDERED_ROWS / 2)]
      : rows;
  for (const row of visible) {
    const type = row.type === 'add' ? 'add' : row.type === 'del' ? 'del' : row.type === 'skip' ? 'skip' : 'same';
    const line = el('div', `diff-row is-${type}`);
    line.append(el('span', 'diff-sign', type === 'add' ? '+' : type === 'del' ? '−' : type === 'skip' ? '…' : ' '));
    line.append(el('span', 'diff-text', row.text === '' ? ' ' : row.text));
    body.append(line);
  }
  container.append(body);

  if (!rows.length) {
    container.append(el('p', 'diff-empty muted', '这两个版本没有差异。'));
  }

  if (onRollback) {
    const actions = el('div', 'diff-actions');
    const rollback = el('button', 'btn', '回滚到此版本');
    rollback.type = 'button';
    rollback.dataset.rollback = 'true';
    rollback.setAttribute('aria-label', `回滚到 ${toLabel}`);
    rollback.addEventListener('click', () => onRollback());
    actions.append(rollback);
    container.append(actions);
  }
}
