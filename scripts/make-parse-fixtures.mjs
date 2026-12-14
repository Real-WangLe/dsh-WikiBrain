#!/usr/bin/env node
/**
 * 生成 `lib/host/parse.js` 的测试夹具（幂等，可重复运行）。
 *
 * 用法：node scripts/make-parse-fixtures.mjs [输出目录]
 *   默认输出目录：test/fixtures/parse
 *
 * 生成物：
 *   manual.docx        中文标题 + 列表 + 3×3 表格
 *   sheet.xlsx         2 个 sheet，其中一个 2100 行（触发 2000 行截断）
 *   table.pdf          4 行 3 列、列 x 固定（应重建为 Markdown 表）
 *   ambiguous.pdf      列数不一致的多行（应输出"疑似表格"）
 *   plain.pdf          几段普通文本（不应被当成表）
 *   scanned.pdf        只有矩形/线条、无文字算子（无文字层）
 *   encrypted.pdf      手写的最小加密 PDF（pdf-lib 1.17 不支持加密选项）
 *   gbk.txt            GBK 编码的中文
 *   utf8-bom.txt       带 BOM 的 UTF-8
 *   crlf.txt           CRLF 换行
 *   empty.txt          0 字节
 *   tiny.png           4×4 PNG（手写字节）
 *
 * 运行时依赖（本脚本是开发夹具工具，lib/ 不引用）：docx / xlsx / pdf-lib。
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType } from 'docx';
import XLSX from 'xlsx';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = process.argv[2] ? path.resolve(process.argv[2]) : path.join(repo, 'test', 'fixtures', 'parse');
fs.mkdirSync(outDir, { recursive: true });

const write = (name, data) => {
  const abs = path.join(outDir, name);
  fs.writeFileSync(abs, data);
  return { name, bytes: Buffer.byteLength(data) };
};

// ---------------------------------------------------------------- docx

async function makeDocx() {
  const cell = (text) => new TableCell({
    children: [new Paragraph({ children: [new TextRun({ text })] })],
  });
  const table = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({ children: ['错误码', '含义', '处置'].map(cell) }),
      new TableRow({ children: ['E-01', '显存打满', '检查限流器'].map(cell) }),
      new TableRow({ children: ['F-02', '制动缓解慢', '检查风压'].map(cell) }),
    ],
  });
  const doc = new Document({
    sections: [{
      children: [
        new Paragraph({ text: '推理服务运维说明', heading: HeadingLevel.HEADING_1 }),
        new Paragraph({ text: '本说明适用于示例服务的推理系统日常维护。' }),
        new Paragraph({ text: '适用范围', heading: HeadingLevel.HEADING_2 }),
        new Paragraph({ text: '集群内运维与线上故障处置。' }),
        new Paragraph({ text: '检查顺序', heading: HeadingLevel.HEADING_2 }),
        new Paragraph({ text: '先断电，再验电，最后挂牌。', bullet: { level: 0 } }),
        new Paragraph({ text: '确认限流器状态。', bullet: { level: 0 } }),
        new Paragraph({ text: '记录错误码。', bullet: { level: 0 } }),
        new Paragraph({ text: '错误码对照', heading: HeadingLevel.HEADING_2 }),
        table,
        new Paragraph({ text: '上表数值为示例值。' }),
      ],
    }],
  });
  return Packer.toBuffer(doc);
}

// ---------------------------------------------------------------- xlsx

function makeXlsx() {
  const wb = XLSX.utils.book_new();
  const summary = XLSX.utils.aoa_to_sheet([
    ['项目', '数量', '备注'],
    ['推理模型实例', 4, '示例值'],
    ['批处理单元', 2, ''],
    ['', '', ''],
  ]);
  XLSX.utils.book_append_sheet(wb, summary, '汇总');

  const detailRows = [['序号', '部件', '状态']];
  for (let i = 1; i <= 2099; i++) {
    detailRows.push([i, `部件-${i}`, i % 3 === 0 ? '待修' : '正常']);
  }
  const detail = XLSX.utils.aoa_to_sheet(detailRows);
  XLSX.utils.book_append_sheet(wb, detail, '明细');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

// ---------------------------------------------------------------- pdf

const TABLE_COL_X = [72, 240, 400];
const TABLE_ROWS = [
  ['Code', 'Symptom', 'Action'],
  ['E-01', 'Pump noise', 'Replace seal'],
  ['F-02', 'Valve stuck', 'Clean valve'],
  ['F-03', 'Sensor drift', 'Recalibrate'],
];

function drawLines(page, font, lines) {
  // lines: [{ y, cells: [{ x, text }] }]
  for (const line of lines) {
    for (const cell of line.cells) {
      page.drawText(cell.text, { x: cell.x, y: line.y, size: 12, font, color: rgb(0, 0, 0) });
    }
  }
}

async function makePdf(kind) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);

  if (kind === 'table') {
    drawLines(page, font, TABLE_ROWS.map((cells, i) => ({
      y: 700 - i * 20,
      cells: cells.map((text, c) => ({ x: TABLE_COL_X[c], text })),
    })));
  } else if (kind === 'ambiguous') {
    drawLines(page, font, [
      { y: 700, cells: [{ x: 72, text: 'Item' }, { x: 220, text: 'Qty' }] },
      { y: 680, cells: [{ x: 72, text: 'A-100' }, { x: 200, text: '12' }, { x: 360, text: 'ok' }] },
      { y: 660, cells: [{ x: 72, text: 'B-200' }, { x: 240, text: '7' }] },
      { y: 640, cells: [{ x: 72, text: 'C-300' }, { x: 260, text: '9' }, { x: 420, text: 'no' }] },
    ]);
  } else if (kind === 'plain') {
    drawLines(page, font, [
      { y: 700, cells: [{ x: 72, text: 'Section one of the analysis report.' }] },
      { y: 684, cells: [{ x: 72, text: 'It keeps a single text column.' }] },
      { y: 640, cells: [{ x: 72, text: 'Section two starts after a blank gap.' }] },
      { y: 624, cells: [{ x: 72, text: 'No table is present here.' }] },
      { y: 580, cells: [{ x: 72, text: 'Section three closes the document.' }] },
    ]);
  } else if (kind === 'scanned') {
    page.drawRectangle({ x: 60, y: 600, width: 480, height: 120, borderWidth: 2, borderColor: rgb(0, 0, 0) });
    page.drawLine({ start: { x: 60, y: 560 }, end: { x: 540, y: 560 }, thickness: 2 });
    page.drawLine({ start: { x: 60, y: 520 }, end: { x: 540, y: 520 }, thickness: 2 });
    page.drawRectangle({ x: 60, y: 400, width: 200, height: 80, borderWidth: 1, borderColor: rgb(0.2, 0.2, 0.2) });
  } else {
    throw new Error(`unknown pdf kind: ${kind}`);
  }
  return doc.save();
}

/** pdf-lib 1.17 不支持加密；手写一个带 /Encrypt 字典的最小 PDF（经典 xref）。 */
function makeEncryptedPdf() {
  const hex = (n) => 'AB'.repeat(n);
  const id = '0123456789ABCDEF0123456789ABCDEF';
  const objs = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
  objs[3] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 5 0 R '
    + '/Resources << /Font << /F1 6 0 R >> >> >>';
  objs[4] = `<< /Filter /Standard /V 1 /R 2 /O <${hex(32)}> /U <${hex(32)}> /P -1 >>`;
  const stream = 'BT /F1 24 Tf 72 700 Td (This document is password protected) Tj ET';
  objs[5] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  objs[6] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';

  let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets = [0];
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = Buffer.byteLength(out, 'latin1');
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const startxref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i++) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R /Encrypt 4 0 R /ID [<${id}> <${id}>] >>\n`
    + `startxref\n${startxref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// ---------------------------------------------------------------- text

/**
 * 反向构造 GBK 编码：Node 只有 GBK 解码器，没有编码器。
 * 用 TextDecoder('gbk', {fatal:true}) 遍历所有合法双字节组合，得到 char→bytes 对照表。
 */
function buildGbkEncoder() {
  const decoder = new TextDecoder('gbk', { fatal: true });
  const map = new Map();
  for (let lead = 0x81; lead <= 0xfe; lead++) {
    for (let trail = 0x40; trail <= 0xfe; trail++) {
      if (trail === 0x7f) continue;
      let ch;
      try { ch = decoder.decode(Uint8Array.from([lead, trail])); } catch { continue; }
      if (!ch || ch.length !== 1 || ch === '\uFFFD') continue;
      if (!map.has(ch)) map.set(ch, [lead, trail]);
    }
  }
  return map;
}

function gbkEncode(map, text) {
  const bytes = [];
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code < 0x80) { bytes.push(code); continue; }
    const pair = map.get(ch);
    if (!pair) throw new Error(`GBK 对照表里没有字符：${ch}`);
    bytes.push(pair[0], pair[1]);
  }
  return Buffer.from(bytes);
}

const GBK_TEXT = [
  '推理服务运维说明',
  '',
  '第 4 章 故障处理',
  '',
  '- 错误码 E-01：显存打满，检查限流器。',
  '- 错误码 E-02：缓存命中率偏低，检查前缀模板。',
  '',
].join('\n');

// ---------------------------------------------------------------- png

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = -1;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function makeTinyPng(size = 4) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc(size * (1 + size * 4));
  for (let y = 0; y < size; y++) {
    const row = y * (1 + size * 4);
    raw[row] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const p = row + 1 + x * 4;
      raw[p] = x * 60; raw[p + 1] = y * 60; raw[p + 2] = 160; raw[p + 3] = 255;
    }
  }
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------- main

const written = [];

written.push(write('manual.docx', await makeDocx()));
written.push(write('sheet.xlsx', makeXlsx()));
for (const kind of ['table', 'ambiguous', 'plain', 'scanned']) {
  written.push(write(`${kind}.pdf`, await makePdf(kind)));
}
written.push(write('encrypted.pdf', makeEncryptedPdf()));

const gbkMap = buildGbkEncoder();
const gbk = gbkEncode(gbkMap, GBK_TEXT);
// 自校验：这几个字的标准 GBK 字节是固定的（测试里也断言）
// 自校验用的标准 GBK 字节（测试里也断言同一组常量）。
const expect = {
  故障: 'b9cad5cf',
  推理: 'cdc6c0ed',
  说明: 'cbb5c3f7',
};
for (const [word, hex] of Object.entries(expect)) {
  const got = gbkEncode(gbkMap, word).toString('hex');
  if (got !== hex) throw new Error(`GBK 对照表自校验失败：${word} = ${got}，期望 ${hex}`);
}
written.push(write('gbk.txt', gbk));

written.push(write('utf8-bom.txt', Buffer.concat([
  Buffer.from([0xef, 0xbb, 0xbf]),
  Buffer.from('# 带 BOM 的标题\n\n正文一行。\n', 'utf8'),
])));
written.push(write('crlf.txt', Buffer.from('第一行\r\n第二行\r\n\r\n第三行\r\n', 'utf8')));
written.push(write('empty.txt', Buffer.alloc(0)));
written.push(write('tiny.png', makeTinyPng(4)));
// 4×4 图片的其它扩展名（parse 只看扩展名，不读内容）
written.push(write('tiny.jpg', makeTinyPng(4)));
written.push(write('tiny.webp', makeTinyPng(4)));

for (const w of written) {
  console.log(`${w.name.padEnd(16)} ${String(w.bytes).padStart(7)} bytes`);
}
console.log(`\n输出目录：${path.relative(repo, outDir) || '.'}`);
