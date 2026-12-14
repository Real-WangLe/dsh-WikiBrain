/**
 * `lib/host/parse.js` 单元测试。
 *
 * 夹具：test/fixtures/parse/**（由 scripts/make-parse-fixtures.mjs 生成，已提交；
 * 缺失时本文件会在 before 里自动补生成）。
 * 临时文件：仓库内 `.tmp-test/c1-*`，只清理本文件自己建的子目录。
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  PARSE_LIMITS,
  chunkText,
  parseFile,
  supportedKind,
} from '../lib/host/parse.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = path.join(repo, 'test', 'fixtures', 'parse');
const tmpRoot = path.join(repo, '.tmp-test');
const fixture = (name) => path.join(fixtures, name);

/** @type {string} */
let tmpDir;

/** 断言 parseFile 以指定 err.code 拒绝。 */
async function rejectsWithCode(promise, code, label = '') {
  await assert.rejects(promise, (err) => {
    assert.equal(err.code, code, `${label} 期望 ${code}，实际 ${err.code}：${err.message}`);
    return true;
  }, label);
}

/** 写一个临时文件，返回绝对路径。 */
async function tmpFile(name, data) {
  const abs = path.join(tmpDir, name);
  await fs.writeFile(abs, data);
  return abs;
}

before(async () => {
  // 夹具缺失时补生成（幂等）
  try {
    await fs.access(fixture('manual.docx'));
    await fs.access(fixture('sheet.xlsx'));
    await fs.access(fixture('ambiguous.pdf'));
  } catch {
    execFileSync(process.execPath, ['--no-warnings', path.join(repo, 'scripts', 'make-parse-fixtures.mjs')], {
      cwd: repo,
      stdio: 'pipe',
    });
  }
  await fs.mkdir(tmpRoot, { recursive: true });
  tmpDir = await fs.mkdtemp(path.join(tmpRoot, 'c1-'));
});

after(async () => {
  if (tmpDir) await fs.rm(tmpDir, { recursive: true, force: true });
});

// ------------------------------------------------------------------ 基础

describe('supportedKind / PARSE_LIMITS', () => {
  test('supportedKind 把文本类扩展名都识别为 text', () => {
    for (const ext of ['.md', '.txt', '.csv', '.json', '.log']) {
      assert.equal(supportedKind(ext), 'text', ext);
    }
  });

  test('supportedKind 识别 docx / xlsx / pdf / 图片', () => {
    assert.equal(supportedKind('.docx'), 'docx');
    assert.equal(supportedKind('.xlsx'), 'xlsx');
    assert.equal(supportedKind('.pdf'), 'pdf');
    for (const ext of ['.png', '.jpg', '.jpeg', '.webp', '.gif']) {
      assert.equal(supportedKind(ext), 'image', ext);
    }
  });

  test('supportedKind 大小写、不带点、未知扩展名与非法输入', () => {
    assert.equal(supportedKind('.MD'), 'text');
    assert.equal(supportedKind('md'), 'text');
    assert.equal(supportedKind('.PDF'), 'pdf');
    assert.equal(supportedKind('.exe'), null);
    assert.equal(supportedKind(''), null);
    assert.equal(supportedKind(null), null);
    assert.equal(supportedKind(42), null);
  });

  test('PARSE_LIMITS 三个上限符合契约', () => {
    assert.equal(PARSE_LIMITS.maxFileBytes, 20 * 1024 * 1024);
    assert.equal(PARSE_LIMITS.maxRows, 2000);
    assert.equal(PARSE_LIMITS.maxChars, 60000);
  });
});

// ------------------------------------------------------------------ 纯文本

describe('纯文本', () => {
  test('解析 Markdown：kind=text、utf-8、返回全文', async () => {
    const abs = await tmpFile('note.md', '# 标题\n\n正文第一段。\n\n正文第二段。\n');
    const result = await parseFile(abs);
    assert.equal(result.kind, 'text');
    assert.equal(result.meta.encoding, 'utf-8');
    assert.equal(result.meta.truncated, false);
    assert.deepEqual(result.warnings, []);
    assert.equal(result.text, '# 标题\n\n正文第一段。\n\n正文第二段。\n');
  });

  test('去 BOM：utf8-bom.txt 的首字符不是 \\uFEFF', async () => {
    const result = await parseFile(fixture('utf8-bom.txt'));
    assert.equal(result.meta.encoding, 'utf-8');
    assert.ok(!result.text.startsWith('\uFEFF'), '不应残留 BOM');
    assert.ok(result.text.startsWith('# 带 BOM 的标题'));
  });

  test('CRLF → LF：crlf.txt 里没有 \\r', async () => {
    const result = await parseFile(fixture('crlf.txt'));
    assert.ok(!result.text.includes('\r'));
    assert.equal(result.text, '第一行\n第二行\n\n第三行\n');
  });

  test('GBK 兜底：编码记为 gbk，中文解码正确', async () => {
    const raw = await fs.readFile(fixture('gbk.txt'));
    assert.equal(raw.subarray(0, 4).toString('hex'), 'cdc6c0ed', '夹具应是"推理"的 GBK 字节');
    const result = await parseFile(fixture('gbk.txt'));
    assert.equal(result.meta.encoding, 'gbk');
    assert.ok(result.text.startsWith('推理服务运维说明'), result.text);
    assert.ok(result.text.includes('错误码 E-01：显存打满，检查限流器。'));
  });

  test('.csv / .json / .log / .txt 都按 text 处理', async () => {
    const cases = {
      'a.csv': 'a,b\n1,2\n',
      'a.json': '{"a":1}\n',
      'a.log': '2026-12-09 启动\n',
      'a.txt': '纯文本\n',
    };
    for (const [name, content] of Object.entries(cases)) {
      const result = await parseFile(await tmpFile(name, content));
      assert.equal(result.kind, 'text', name);
      assert.equal(result.text, content, name);
    }
  });

  test('超过 6 万字符：meta.truncated=true 但正文不截断', async () => {
    const body = '推理服务检查记录。\n'.repeat(8000); // 80000 字符
    const result = await parseFile(await tmpFile('long.txt', body));
    assert.ok(result.text.length > PARSE_LIMITS.maxChars);
    assert.equal(result.text.length, body.length);
    assert.equal(result.meta.truncated, true);
  });

  test('空文件抛 PARSE_EMPTY', async () => {
    await rejectsWithCode(parseFile(fixture('empty.txt')), 'PARSE_EMPTY');
  });

  test('全空白文件抛 PARSE_EMPTY', async () => {
    const abs = await tmpFile('blank.txt', '   \n\n\t\n  ');
    await rejectsWithCode(parseFile(abs), 'PARSE_EMPTY');
  });

  test('不支持的扩展名抛 PARSE_UNSUPPORTED', async () => {
    const abs = await tmpFile('note.xyz', 'hello');
    await rejectsWithCode(parseFile(abs), 'PARSE_UNSUPPORTED');
  });

  test('文件不存在抛 WIKI_NOT_FOUND', async () => {
    await rejectsWithCode(parseFile(path.join(tmpDir, 'missing.txt')), 'WIKI_NOT_FOUND');
  });

  test('目录抛 PARSE_CORRUPT', async () => {
    const dir = path.join(tmpDir, 'fake.txt');
    await fs.mkdir(dir, { recursive: true });
    await rejectsWithCode(parseFile(dir), 'PARSE_CORRUPT');
  });

  test('超过 20MB 抛 PARSE_TOO_LARGE（先 stat 再读）', async () => {
    const abs = path.join(tmpDir, 'huge.txt');
    const handle = await fs.open(abs, 'w');
    try {
      await handle.truncate(PARSE_LIMITS.maxFileBytes + 1); // 稀疏文件，很快
    } finally {
      await handle.close();
    }
    await assert.rejects(parseFile(abs), (err) => {
      assert.equal(err.code, 'PARSE_TOO_LARGE');
      assert.equal(err.bytes, PARSE_LIMITS.maxFileBytes + 1);
      return true;
    });
  });

  test('同一输入两次解析结果一致（确定性）', async () => {
    const first = await parseFile(fixture('utf8-bom.txt'));
    const second = await parseFile(fixture('utf8-bom.txt'));
    assert.deepEqual(second, first);
  });
});

// ------------------------------------------------------------------ docx

describe('docx', () => {
  test('转成 Markdown：标题、列表、3×3 表格', async () => {
    const result = await parseFile(fixture('manual.docx'));
    assert.equal(result.kind, 'docx');
    assert.ok(result.text.startsWith('# 推理服务运维说明'), result.text.slice(0, 80));
    assert.ok(result.text.includes('## 错误码对照'));
    assert.match(result.text, /^[-*] +先断电，再验电，最后挂牌。$/m);
    assert.ok(result.text.includes('| 错误码 | 含义 | 处置 |'), '表格应变成 Markdown 表');
    assert.ok(result.text.includes('| --- | --- | --- |'), '表格应有表头分隔行');
    assert.ok(result.text.includes('| E-01 | 显存打满 | 检查限流器 |'));
    assert.equal(result.meta.truncated, false);
  });

  test('损坏的 docx 抛 PARSE_CORRUPT', async () => {
    const good = await fs.readFile(fixture('manual.docx'));
    const abs = await tmpFile('corrupt.docx', good.subarray(0, 400));
    await rejectsWithCode(parseFile(abs), 'PARSE_CORRUPT');
  });

  test('加密的 docx（OLE/CFB 容器）抛 PARSE_ENCRYPTED', async () => {
    const cfb = Buffer.alloc(2048);
    Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(cfb);
    await rejectsWithCode(parseFile(await tmpFile('locked.docx', cfb)), 'PARSE_ENCRYPTED');
  });
});

// ------------------------------------------------------------------ xlsx

describe('xlsx', () => {
  test('每个 sheet 一张 Markdown 表，meta.sheets 记名字', async () => {
    const result = await parseFile(fixture('sheet.xlsx'));
    assert.equal(result.kind, 'xlsx');
    assert.deepEqual(result.meta.sheets, ['汇总', '明细']);
    assert.equal(result.meta.tables, 2);
    assert.ok(result.text.includes('## 汇总'));
    assert.ok(result.text.includes('## 明细'));
    assert.ok(result.text.includes('| 项目 | 数量 | 备注 |'));
    assert.ok(result.text.includes('| 推理模型实例 | 4 | 示例值 |'));
    assert.ok(result.text.includes('| 批处理单元 | 2 |  |'), '空单元格留空');
  });

  test('2100 行 sheet 截断到 2000 行并给 warning', async () => {
    const result = await parseFile(fixture('sheet.xlsx'));
    assert.equal(result.meta.truncated, true);
    assert.ok(result.warnings.includes('sheet 明细 超过 2000 行，已截断'), result.warnings.join(' / '));
    const detailLines = result.text.split('\n').filter((line) => /^\| \d+ \| 部件-/.test(line));
    assert.equal(detailLines.length, 1999, '表头 + 1999 行数据 = 2000 行');
    assert.ok(!result.text.includes('| 2000 | 部件-2000 |'));
  });

  test('损坏的 xlsx 抛 PARSE_CORRUPT', async () => {
    const good = await fs.readFile(fixture('sheet.xlsx'));
    await rejectsWithCode(parseFile(await tmpFile('corrupt.xlsx', good.subarray(0, 3000))), 'PARSE_CORRUPT');
  });

  test('加密的 xlsx（OLE/CFB 容器）抛 PARSE_ENCRYPTED', async () => {
    const cfb = Buffer.alloc(2048);
    Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(cfb);
    await rejectsWithCode(parseFile(await tmpFile('locked.xlsx', cfb)), 'PARSE_ENCRYPTED');
  });
});

// ------------------------------------------------------------------ pdf

describe('pdf', () => {
  test('重建表格：输出 Markdown 表头分隔行，meta 记页数与表数', async () => {
    const result = await parseFile(fixture('table.pdf'));
    assert.equal(result.kind, 'pdf');
    assert.equal(result.meta.pages, 1);
    assert.equal(result.meta.tables, 1);
    assert.deepEqual(result.warnings, []);
    assert.match(result.text, /^\| Code \| Symptom \| Action \|$/m);
    assert.match(result.text, /^\| --- \| --- \| --- \|$/m);
    assert.ok(result.text.includes('| E-01 | Pump noise | Replace seal |'));
    assert.ok(!result.text.includes('> 疑似表格'));
  });

  test('列数不一致/列漂移 → 疑似表格 + warning', async () => {
    const result = await parseFile(fixture('ambiguous.pdf'));
    assert.equal(result.kind, 'pdf');
    assert.equal(result.meta.tables, 0);
    assert.match(result.text, /^> 疑似表格：/m);
    assert.ok(result.text.includes(' | '), '原文应按行用 " | " 连接');
    assert.deepEqual(result.warnings, ['第 1 页有疑似表格未能重建']);
  });

  test('普通 PDF：按行输出、段落之间留空行、不当成表', async () => {
    const result = await parseFile(fixture('plain.pdf'));
    assert.equal(result.kind, 'pdf');
    assert.equal(result.meta.tables, 0);
    assert.deepEqual(result.warnings, []);
    assert.ok(result.text.startsWith('Section one of the analysis report.'));
    assert.ok(result.text.includes('It keeps a single text column.'));
    assert.ok(result.text.includes('No table is present here.'));
    // 段落间距 44pt、行距 16pt → 应该出现空行
    assert.ok(/\n\nSection two/.test(result.text), '段落之间应有空行');
    assert.ok(!result.text.includes('|'));
  });

  test('无文字层（扫描件）抛 PARSE_SCANNED_PDF', async () => {
    await rejectsWithCode(parseFile(fixture('scanned.pdf')), 'PARSE_SCANNED_PDF');
  });

  test('加密的 PDF 抛 PARSE_ENCRYPTED', async () => {
    await rejectsWithCode(parseFile(fixture('encrypted.pdf')), 'PARSE_ENCRYPTED');
  });

  test('损坏的 PDF 抛 PARSE_CORRUPT', async () => {
    await rejectsWithCode(parseFile(await tmpFile('corrupt.pdf', Buffer.alloc(1024))), 'PARSE_CORRUPT');
    await rejectsWithCode(parseFile(await tmpFile('junk.pdf', 'not a pdf at all\n')), 'PARSE_CORRUPT');
  });

  test('同一份 PDF 两次解析结果一致（确定性）', async () => {
    const first = await parseFile(fixture('table.pdf'));
    const second = await parseFile(fixture('table.pdf'));
    assert.deepEqual(second, first);
  });
});

// ------------------------------------------------------------------ 图片

describe('图片', () => {
  test('图片只返回 kind=image，不读图', async () => {
    for (const name of ['tiny.png', 'tiny.jpg', 'tiny.webp']) {
      const result = await parseFile(fixture(name));
      assert.equal(result.kind, 'image', name);
      assert.equal(result.text, '', name);
      assert.deepEqual(result.warnings, [], name);
      assert.deepEqual(result.meta, {}, name);
    }
    const gif = await tmpFile('tiny.gif', await fs.readFile(fixture('tiny.png')));
    assert.equal((await parseFile(gif)).kind, 'image');
  });

  test('空图片文件抛 PARSE_EMPTY', async () => {
    await rejectsWithCode(parseFile(await tmpFile('empty.png', Buffer.alloc(0))), 'PARSE_EMPTY');
  });
});

// ------------------------------------------------------------------ chunkText

describe('chunkText', () => {
  test('空文本 / 全空白 → []', () => {
    assert.deepEqual(chunkText(''), []);
    assert.deepEqual(chunkText('   \n\n\t '), []);
    assert.deepEqual(chunkText(null), []);
  });

  test('短文本原样返回单块', () => {
    const text = '# 标题\n\n一段正文。\n';
    assert.deepEqual(chunkText(text), [text.trim()]);
  });

  test('优先在 # 标题边界切', () => {
    const text = `# A\n\n${'a'.repeat(40)}\n\n# B\n\n${'b'.repeat(40)}`;
    const chunks = chunkText(text, { maxChars: 50 });
    assert.equal(chunks.length, 2);
    assert.ok(chunks[0].startsWith('# A'));
    assert.ok(chunks[1].startsWith('# B'));
    assert.ok(chunks[0].includes('a'.repeat(40)));
    assert.ok(chunks[1].includes('b'.repeat(40)));
  });

  test('每块 ≤ maxChars、不切断行、顺序保持', () => {
    const source = [
      '# 第一节',
      '',
      ...Array.from({ length: 24 }, (_, i) => `第一节第 ${i} 行，${'-'.repeat(12)}`),
      '',
      '# 第二节',
      '',
      ...Array.from({ length: 24 }, (_, i) => `第二节第 ${i} 行，${'='.repeat(12)}`),
      '',
      '## 第二节小节',
      '',
      ...Array.from({ length: 12 }, (_, i) => `小节第 ${i} 行，${'*'.repeat(10)}`),
      '',
    ].join('\n');

    const chunks = chunkText(source, { maxChars: 200 });
    assert.ok(chunks.length > 2, `应该切成多块，实际 ${chunks.length}`);

    for (const chunk of chunks) {
      assert.ok(chunk.length <= 200, `块长度 ${chunk.length} 超过 200`);
    }

    const sourceLines = source.split('\n').map((line) => line.trim()).filter(Boolean);
    const chunkLines = chunks.flatMap((chunk) => chunk.split('\n').map((line) => line.trim()).filter(Boolean));
    assert.deepEqual(chunkLines, sourceLines, '行不能被切断，顺序也不能变');
  });

  test('单个长段落按空行切开', () => {
    const paragraph = (tag, n) => `${tag}\n${`${tag} 行内容\n`.repeat(0)}${Array.from({ length: n }, () => `${tag}${'x'.repeat(20)}`).join('\n')}`;
    const text = `${paragraph('A', 6)}\n\n${paragraph('B', 6)}\n\n${paragraph('C', 6)}`;
    const chunks = chunkText(text, { maxChars: 150 });
    assert.ok(chunks.length >= 2);
    for (const chunk of chunks) {
      assert.ok(chunk.length <= 150, `块长度 ${chunk.length} 超过 150`);
      assert.ok(!chunk.startsWith('\n'));
      assert.ok(!chunk.endsWith('\n'));
    }
  });

  test('单行超长时整行保留（不切断一行）', () => {
    const giant = 'X'.repeat(500);
    const text = `${giant}\n短行。`;
    const chunks = chunkText(text, { maxChars: 100 });
    assert.equal(chunks.length, 2);
    assert.equal(chunks[0], giant);
    assert.equal(chunks[1], '短行。');
  });

  test('默认 maxChars = PARSE_LIMITS.maxChars', () => {
    const text = Array.from({ length: 9000 }, (_, i) => `第 ${i} 行，${'记'.repeat(10)}`).join('\n');
    const chunks = chunkText(text);
    assert.ok(chunks.length >= 2);
    for (const chunk of chunks) assert.ok(chunk.length <= PARSE_LIMITS.maxChars);
  });

  test('chunkText 不丢内容：所有行按顺序出现', () => {
    const text = ['# 甲', '', '行一', '行二', '', '## 乙', '', '行三'].join('\n');
    assert.deepEqual(chunkText(text, { maxChars: 15 }), ['# 甲\n\n行一\n行二', '## 乙\n\n行三']);
  });
});
