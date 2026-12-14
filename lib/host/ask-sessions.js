// ask-sessions.js —— 每个知识库的 AI 会话记录（历史会话 / 新建会话用）。
//
// 存在 `<kb>/.wiki-brain/ask-sessions.json`：
//
//   {
//     "version": 1,
//     "sessions": [
//       { "id": "…", "title": "显存打满怎么处理", "createdAt": "2026-12-11T10:00:00.000Z",
//         "updatedAt": "2026-12-11T10:03:00.000Z", "messages": [ {…}, {…} ] }
//     ]
//   }
//
// 约束（与任务书一致）：
//   - 消息体是**不透明 JSON**：客户端控形，后端只校验「是数组 / 单条是对象 / 单条 ≤ 64KB」；
//   - 单会话最多 200 条消息（超出裁掉最旧的），最多 50 个会话（超出裁掉最久没更新的）；
//   - 整份文件设总字节预算（8MB），超了继续裁，避免一个库把磁盘写爆；
//   - 原子写（复用 fsx.writeFileAtomic）；损坏 / 手改坏了的 JSON 读成空表并在下次写入时自愈；
//   - 会话列表按 `updatedAt` 倒序（最新在前）。

import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { resolveInRoot, writeFileAtomic } from './fsx.js';

/** 会话文件（相对知识库根）。 */
export const ASK_SESSIONS_PATH = path.join('.wiki-brain', 'ask-sessions.json');

/** 单会话消息上限：超出裁旧。 */
export const MAX_SESSION_MESSAGES = 200;
/** 会话总数上限：超出裁掉最久没更新的。 */
export const MAX_SESSIONS = 50;
/** 单条消息的序列化上限（64KB）。 */
export const MAX_MESSAGE_BYTES = 64 * 1024;
/** 整份文件的总字节预算（8MB）。 */
export const MAX_STORE_BYTES = 8 * 1024 * 1024;
/** 标题长度上限。 */
export const MAX_TITLE_LENGTH = 80;

const STORE_VERSION = 1;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** @param {string} code @param {string} message */
function badInput(code, message) {
  const err = /** @type {Error & { code: string }} */ (new Error(message));
  err.code = code;
  return err;
}

/** @param {unknown} value @returns {string} */
function str(value) {
  return typeof value === 'string' ? value : '';
}

/** @param {string} text @param {number} max @returns {string} */
function clip(text, max) {
  const value = str(text).replace(/\s+/g, ' ').trim();
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(1, max - 1))}…`;
}

/** @param {string} kbRoot @returns {string} */
function rootOf(kbRoot) {
  const root = path.resolve(str(kbRoot) || '.');
  return root;
}

/** 会话文件绝对路径（走 resolveInRoot：根为空 / 越界都会直接抛 WIKI_BAD_PATH）。 */
export function sessionsFile(kbRoot) {
  return resolveInRoot(rootOf(kbRoot), ASK_SESSIONS_PATH);
}

/** 容器对象 → 数组；坏 JSON / 坏形状读成空表（自愈：下次写入覆盖）。 */
function normalizeStore(raw) {
  const sessions = Array.isArray(raw?.sessions) ? raw.sessions : [];
  /** @type {any[]} */
  const out = [];
  for (const item of sessions) {
    const session = normalizeSession(item);
    if (session) out.push(session);
  }
  return out;
}

/**
 * 读取时的宽松规整：坏会话 / 坏消息直接丢掉，绝不让一次读把接口拖死。
 * @param {any} raw
 */
function normalizeSession(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = str(raw.id).trim();
  // id 是外部键：只认安全字符，手改坏的会话直接丢（自愈），免得后面 GET/DELETE 打不开。
  if (id === '' || ID_PATTERN.test(id) === false) return null;
  const messages = Array.isArray(raw.messages) ? raw.messages : [];
  /** @type {any[]} */
  const kept = [];
  for (const message of messages) {
    const normalized = normalizeMessageLoose(message);
    if (normalized) kept.push(normalized);
  }
  const createdAt = str(raw.createdAt) || new Date(0).toISOString();
  const updatedAt = str(raw.updatedAt) || createdAt;
  return {
    id,
    title: clip(raw.title, MAX_TITLE_LENGTH) || deriveTitle(kept),
    createdAt,
    updatedAt,
    messages: kept.slice(-MAX_SESSION_MESSAGES),
  };
}

/** 读路径：坏消息丢掉（返回 null）。 */
function normalizeMessageLoose(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  let json;
  try {
    json = JSON.stringify(raw);
  } catch {
    return null;
  }
  if (typeof json !== 'string' || Buffer.byteLength(json, 'utf8') > MAX_MESSAGE_BYTES) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/** 写路径：坏消息是调用方的 bug，直接报 400（而不是悄悄丢数据）。 */
function validateMessages(messages) {
  if (!Array.isArray(messages)) throw badInput('BAD_REQUEST', 'messages 必须是数组');
  const kept = messages.slice(-MAX_SESSION_MESSAGES);
  return kept.map((raw, index) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw badInput('BAD_REQUEST', `messages[${index}] 必须是 JSON 对象`);
    }
    let json;
    try {
      json = JSON.stringify(raw);
    } catch {
      throw badInput('BAD_REQUEST', `messages[${index}] 不能序列化成 JSON`);
    }
    if (typeof json !== 'string') throw badInput('BAD_REQUEST', `messages[${index}] 不能序列化成 JSON`);
    if (Buffer.byteLength(json, 'utf8') > MAX_MESSAGE_BYTES) {
      throw badInput('BAD_REQUEST', `messages[${index}] 超过 ${Math.round(MAX_MESSAGE_BYTES / 1024)}KB 上限`);
    }
    // 反序列化一次，把 undefined / 函数之类的脏东西挡在落盘之前。
    return JSON.parse(json);
  });
}

/**
 * 标题：优先客户端给的；没给就取第一条用户消息；再没有就是「未命名会话」。
 * @param {any[]} messages
 */
function deriveTitle(messages) {
  for (const message of Array.isArray(messages) ? messages : []) {
    if (str(message?.role) !== 'user') continue;
    const text = clip(message?.text ?? message?.content, MAX_TITLE_LENGTH);
    if (text !== '') return text;
  }
  return '未命名会话';
}

/** 按 updatedAt 倒序（同时间按 id 稳定排序，避免两次读取顺序漂移）。 */
function sortSessions(sessions) {
  return [...sessions].sort((a, b) => {
    const left = str(a?.updatedAt);
    const right = str(b?.updatedAt);
    if (left !== right) return left < right ? 1 : -1;
    return str(a?.id) < str(b?.id) ? -1 : str(a?.id) > str(b?.id) ? 1 : 0;
  });
}

/** 裁到「会话数 / 总字节」预算内：先丢最久没更新的会话，只剩一个还超就继续丢最旧的消息。 */
function enforceBudget(sessions) {
  const list = sortSessions(sessions).slice(0, MAX_SESSIONS);
  const sizeOf = (items) => Buffer.byteLength(JSON.stringify({ version: STORE_VERSION, sessions: items }), 'utf8');
  while (list.length > 1 && sizeOf(list) > MAX_STORE_BYTES) list.pop();
  const only = list[0];
  if (only) {
    while (only.messages.length > 0 && sizeOf(list) > MAX_STORE_BYTES) {
      only.messages = only.messages.slice(1);
    }
  }
  return list;
}

/** 列表用的元信息（不带消息体）。 */
function metaOf(session) {
  return {
    id: session.id,
    title: session.title,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    count: Array.isArray(session.messages) ? session.messages.length : 0,
  };
}

/**
 * 读整份会话表。文件不存在 / 坏 JSON / 坏形状 → 空表，不抛错。
 * @param {string} kbRoot
 * @returns {Promise<{ sessions: any[], corrupt: boolean, exists: boolean }>}
 */
export async function readAskSessions(kbRoot) {
  const file = sessionsFile(kbRoot);
  let raw;
  try {
    raw = await fs.readFile(file, 'utf8');
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
      return { sessions: [], corrupt: false, exists: false };
    }
    throw err;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { sessions: [], corrupt: true, exists: true };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { sessions: [], corrupt: true, exists: true };
  }
  const sessions = sortSessions(normalizeStore(parsed));
  const rawSessions = parsed.sessions;
  // 「坏形状」也算 corrupt：sessions 不是数组，或原文件里有会话但一条都没活下来。
  const corrupt = !Array.isArray(rawSessions) || (rawSessions.length > 0 && sessions.length === 0);
  return { sessions, corrupt, exists: true };
}

/**
 * 列出会话（只给元信息，按 updatedAt 倒序）。
 * @param {string} kbRoot
 * @returns {Promise<{id:string,title:string,createdAt:string,updatedAt:string,count:number}[]>}
 */
export async function listAskSessions(kbRoot) {
  const { sessions } = await readAskSessions(kbRoot);
  return sessions.map(metaOf);
}

/**
 * 读一个会话（带消息体）。不存在 → null。
 * @param {string} kbRoot
 * @param {string} id
 * @returns {Promise<{id:string,title:string,createdAt:string,updatedAt:string,messages:any[]} | null>}
 */
export async function getAskSession(kbRoot, id) {
  const wanted = str(id).trim();
  if (wanted === '') return null;
  const { sessions } = await readAskSessions(kbRoot);
  const hit = sessions.find((session) => session.id === wanted);
  return hit ? { ...hit, messages: hit.messages.map((message) => message) } : null;
}

/**
 * 新建或更新一个会话。
 * - 传了 id 且存在 → 覆盖消息、按需更新标题、保留 createdAt、刷新 updatedAt；
 * - 没传 id / 不存在 → 新建。
 * @param {string} kbRoot
 * @param {{ id?: string, title?: string, messages: any[] }} input
 * @returns {Promise<{id:string,title:string,createdAt:string,updatedAt:string,count:number,created:boolean}>}
 */
export async function upsertAskSession(kbRoot, input = {}) {
  const messages = validateMessages(input?.messages);
  const existing = await readAskSessions(kbRoot);
  const sessions = existing.sessions;
  const requested = str(input?.id).trim();
  if (requested !== '' && ID_PATTERN.test(requested) === false) {
    throw badInput('BAD_REQUEST', `会话 id 不合法：${requested}`);
  }
  const now = new Date().toISOString();
  const index = requested === '' ? -1 : sessions.findIndex((session) => session.id === requested);
  const givenTitle = clip(input?.title, MAX_TITLE_LENGTH);

  /** @type {any} */
  let session;
  let created = false;
  if (index >= 0) {
    session = sessions[index];
    session.messages = messages;
    if (givenTitle !== '') session.title = givenTitle;
    session.updatedAt = now;
  } else {
    created = true;
    session = {
      id: requested !== '' ? requested : randomUUID(),
      title: givenTitle !== '' ? givenTitle : deriveTitle(messages),
      createdAt: now,
      updatedAt: now,
      messages,
    };
    sessions.push(session);
  }

  const next = enforceBudget(sessions);
  await persist(kbRoot, next);
  return { ...metaOf(next.find((item) => item.id === session.id) ?? session), created };
}

/**
 * 删掉一个会话。不存在也算成功（幂等）。
 * @param {string} kbRoot
 * @param {string} id
 * @returns {Promise<boolean>} 是否真的删掉了
 */
export async function deleteAskSession(kbRoot, id) {
  const wanted = str(id).trim();
  if (wanted === '') return false;
  const { sessions } = await readAskSessions(kbRoot);
  const next = sessions.filter((session) => session.id !== wanted);
  if (next.length === sessions.length) return false;
  await persist(kbRoot, next);
  return true;
}

/**
 * 落盘（原子写）：读时坏掉的文件到这一步就被覆盖自愈。
 * @param {string} kbRoot
 * @param {any[]} sessions
 */
async function persist(kbRoot, sessions) {
  const file = sessionsFile(kbRoot);
  const payload = `${JSON.stringify({ version: STORE_VERSION, sessions }, null, 2)}\n`;
  await writeFileAtomic(file, payload);
}
