/**
 * suites/_util.mjs — 五套用例共用的小工具：断言、数字来源核对、Markdown 清理。
 */

/** @param {unknown} condition @param {string} message */
export function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/** 全角数字 → 半角，保留其它字符。 @param {unknown} value */
export function normalizeDigits(value) {
  return String(value ?? '').replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
}

/** 只留数字，用于宽松比对（"2026-07-03" → "20260703"）。 @param {unknown} value */
export function digitsOnly(value) {
  return normalizeDigits(value).replace(/\D+/g, '');
}

/**
 * 文本里的数字 token（≥2 位数字，忽略 1–9 这种序数/计数）。
 * "2026-07-03" 会拆成 2026 / 07 / 03 —— 三段都能在原文数字串里找到。
 * @param {unknown} value
 * @returns {string[]}
 */
export function numberTokens(value) {
  /** @type {string[]} */
  const out = [];
  for (const match of normalizeDigits(value).matchAll(/\d+(?:\.\d+)?/g)) {
    const token = match[0];
    if (token.replace(/\D+/g, '').length < 2) continue;
    if (!out.includes(token)) out.push(token);
  }
  return out;
}

/**
 * 找出在原文里找不到出处的数字 token。
 * 判定：原文直接包含该 token，或原文的纯数字串包含该 token 的纯数字（容忍分隔符差异）。
 * @param {unknown} text 被检查的文本
 * @param {unknown} source 资料原文
 * @returns {string[]}
 */
export function missingNumbers(text, source) {
  const haystack = normalizeDigits(source);
  const haystackDigits = digitsOnly(source);
  // 标识符里的数字（页面 ID、案例号、规范号，如 incident-2026-0412 / 案例-2026-0412 / sop-infer-07）
  // 是对已有页面的指代，不是从资料里读来的数值，先遮掉再找数字。
  const masked = normalizeDigits(text).replace(/(?:[A-Za-z\u4e00-\u9fff][A-Za-z0-9\u4e00-\u9fff]*)(?:-[A-Za-z0-9]+)+/g, ' ');
  /** @type {string[]} */
  const missing = [];
  for (const token of numberTokens(masked)) {
    if (haystack.includes(token)) continue;
    const compact = token.replace(/\D+/g, '');
    if (compact !== '' && haystackDigits.includes(compact)) continue;
    missing.push(token);
  }
  return missing;
}

/** 去掉 Markdown 链接的目标（保留文字），避免链接里的页码/日期被当成正文数字。 @param {unknown} markdown */
export function stripLinkTargets(markdown) {
  return String(markdown ?? '').replace(/\]\([^)\n]*\)/g, ']');
}

/** 截短 detail，避免刷屏。 @param {unknown} value @param {number} limit */
export function short(value, limit = 240) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

/** 去掉整段 Markdown 链接（含文字），避免链接文字里的编号被当成正文数字。 @param {unknown} markdown */
export function stripLinks(markdown) {
  return String(markdown ?? '').replace(/\[[^\]\n]*\]\([^)\n]*\)/g, '');
}

/**
 * ingest 结果里「工具已自行修复」的非致命记录（`result.errors` 的一部分）：
 * 规划容错（标题 / 描述 / 领域回落、重复 ID 合并）与来源处理（丢弃死来源、脚注 id 统一）。
 * 这些不让用例失败——整份 ingest 仍然成功——但调用方要把它们打印出来，别让评测悄悄吞掉。
 * 仍判失败的：页面被拒（`type-mismatch`）、计划更新不存在的页面（`update-missing-target`）与任何未知 code。
 */
export const BENIGN_INGEST_CODES = new Set([
  'title-fallback',
  'description-fallback',
  'domain-fallback',
  'duplicate-merged',
  'source-dropped',
  'source-id-merged',
]);

/** @param {any} result @returns {{ fatal: any[], benign: any[] }} */
export function splitIngestErrors(result) {
  const errors = Array.isArray(result?.errors) ? result.errors : [];
  return {
    fatal: errors.filter((error) => !BENIGN_INGEST_CODES.has(String(error?.code))),
    benign: errors.filter((error) => BENIGN_INGEST_CODES.has(String(error?.code))),
  };
}
