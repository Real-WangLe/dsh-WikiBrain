/**
 * logbook.js — 知识库 `log.md` 的只追加时间线（设计文档 §3.6、约定 §4）。
 *
 * - `log.md` 无 frontmatter；日期标题 `## YYYY-MM-DD`（ISO），条目是散文：`* **Kind** 文本`。
 * - 同一天的多条条目共用一个日期标题；日期标题按 `at` 的**本地日期**计算（人读的时间线，与机器时区一致）。
 * - 所有写操作都在写队列里串行执行，这里不做并发保护。
 */
import { readFile, appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ensureDir, pathExists } from './fsx.js'

/** 允许的条目类型（设计文档 §3.6 的示例 + 生命周期操作）。 */
export const LOG_KINDS = ['Ingest', 'Verify', 'Retire', 'Delete', 'Restore', 'Rollback', 'Lint', 'Reindex']

const LOG_FILE = 'log.md'
const HEADING_RE = /^## (\d{4}-\d{2}-\d{2})\s*$/gm

/**
 * 取 `at` 的本地日期标题。
 * @param {Date|string|number} at
 * @returns {string} `YYYY-MM-DD`
 */
export function dateHeading(at) {
  const date = at instanceof Date ? at : new Date(at)
  if (Number.isNaN(date.getTime())) throw new Error(`logbook: 非法时间 ${String(at)}`)
  const y = String(date.getFullYear()).padStart(4, '0')
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/**
 * 读 `log.md` 全文；不存在返回空串。
 * @param {string} root 知识库根目录
 * @returns {Promise<string>}
 */
export async function readLog(root) {
  const file = join(root, LOG_FILE)
  return (await pathExists(file)) ? await readFile(file, 'utf8') : ''
}

/**
 * 追加一条日志。文件不存在则创建；当天已有日期标题则不重复加标题。
 * @param {string} root 知识库根目录
 * @param {{ at: Date|string|number, kind: string, text: string }} entry
 * @returns {Promise<{ path: string, heading: string, created: boolean }>}
 */
export async function appendLog(root, { at, kind, text }) {
  if (!LOG_KINDS.includes(kind)) throw new Error(`logbook: 未知条目类型 ${String(kind)}`)
  const message = String(text ?? '').replace(/\s*\n\s*/g, ' ').trim()
  if (!message) throw new Error('logbook: 条目文本为空')
  const heading = dateHeading(at)
  const file = join(root, LOG_FILE)
  const existed = await pathExists(file)
  const current = existed ? await readFile(file, 'utf8') : ''
  const headings = [...current.matchAll(HEADING_RE)].map((m) => m[1])
  const lastHeading = headings.length > 0 ? headings[headings.length - 1] : null

  let prefix = ''
  if (!existed || current.length === 0) prefix = `# 知识库日志\n\n## ${heading}\n\n`
  else if (lastHeading !== heading) prefix = `${current.endsWith('\n') ? '' : '\n'}\n## ${heading}\n\n`
  else if (!current.endsWith('\n')) prefix = '\n'

  await ensureDir(root)
  await appendFile(file, `${prefix}* **${kind}** ${message}\n`, 'utf8')
  return { path: file, heading, created: !existed }
}
