import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, mkdir, rm } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { appendLog, readLog, dateHeading, LOG_KINDS } from '../lib/host/logbook.js'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..')
const base = join(repo, '.tmp-test')
await mkdir(base, { recursive: true })
const made = []
async function tempKb() {
  const dir = await mkdtemp(join(base, 'logbook-'))
  made.push(dir)
  return dir
}
after(async () => {
  for (const dir of made) await rm(dir, { recursive: true, force: true })
})

test('dateHeading 取本地日期', () => {
  assert.equal(dateHeading(new Date(2026, 11, 9, 1, 0)), '2026-12-09')
  assert.equal(dateHeading(new Date(2026, 11, 9, 23, 30)), '2026-12-09')
  assert.equal(dateHeading(new Date(2026, 0, 5, 0, 0)), '2026-01-05')
  assert.equal(dateHeading(new Date(2026, 11, 9, 12, 0).toISOString()), dateHeading(new Date(2026, 11, 9, 12, 0)))
  assert.throws(() => dateHeading('not-a-date'))
})

test('文件不存在时创建并带标题', async () => {
  const root = await tempKb()
  const r = await appendLog(root, { at: new Date(2026, 11, 9, 1, 0), kind: 'Ingest', text: '推理服务运维说明：新增 4 页，更新 6 页。' })
  assert.equal(r.created, true)
  const text = await readFile(join(root, 'log.md'), 'utf8')
  assert.match(text, /^# 知识库日志\n\n## 2026-12-09\n\n\* \*\*Ingest\*\* 推理服务运维说明：新增 4 页，更新 6 页。\n$/)
})

test('同一天不重复加标题，跨天加新标题', async () => {
  const root = await tempKb()
  await appendLog(root, { at: new Date(2026, 11, 9, 1, 0), kind: 'Ingest', text: 'A' })
  await appendLog(root, { at: new Date(2026, 11, 9, 9, 0), kind: 'Verify', text: 'procedure/sop-latency 由 human:demo 复核。' })
  await appendLog(root, { at: new Date(2026, 11, 10, 9, 0), kind: 'Retire', text: 'concept/old 退役。' })
  const text = await readLog(root)
  assert.equal((text.match(/^## /gm) ?? []).length, 2)
  assert.equal((text.match(/^\* \*\*/gm) ?? []).length, 3)
  assert.ok(text.indexOf('**Verify**') > text.indexOf('**Ingest**'))
  assert.ok(text.indexOf('## 2026-12-10') > text.indexOf('**Verify**'))
})

test('原文件末尾没有换行时补换行', async () => {
  const root = await tempKb()
  await writeFile(join(root, 'log.md'), '## 2026-12-09\n\n* **Ingest** A')
  await appendLog(root, { at: new Date(2026, 11, 9, 10, 0), kind: 'Lint', text: 'B' })
  const text = await readLog(root)
  assert.equal(text, '## 2026-12-09\n\n* **Ingest** A\n* **Lint** B\n')
})

test('多行文本压成一行；空文本与未知类型报错', async () => {
  const root = await tempKb()
  await appendLog(root, { at: new Date(2026, 11, 9, 10, 0), kind: 'Reindex', text: '第一行\n  第二行' })
  const text = await readLog(root)
  assert.match(text, /\* \*\*Reindex\*\* 第一行 第二行\n$/)
  await assert.rejects(() => appendLog(root, { at: new Date(2026, 11, 9, 10, 0), kind: 'Ingest', text: '   ' }))
  await assert.rejects(() => appendLog(root, { at: new Date(2026, 11, 9, 10, 0), kind: 'Bogus', text: 'x' }))
})

test('readLog 对不存在的文件返回空串；LOG_KINDS 覆盖生命周期操作', async () => {
  assert.equal(await readLog(await tempKb()), '')
  for (const kind of ['Ingest', 'Verify', 'Retire', 'Delete', 'Restore', 'Rollback', 'Lint', 'Reindex']) assert.ok(LOG_KINDS.includes(kind))
})
