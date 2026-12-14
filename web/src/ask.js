// 右侧 AI 问答面板（B2a）。
//
// 约定 §6 / 设计文档 §5.3：
//   - `POST /api/wiki-brain/ask` 走 SSE 两段式：先 `basis`（依据页面）再 `answer`（AskResult）。
//   - 依据先点亮星图，答案分步并带可点的引用 chip。
//   - 四种结论分别渲染：ok / insufficient（拒答）/ conflict（矛盾对比）/ not_found。
//   - `error` 事件渲染错误卡片，可重试时不丢问题。
//   - 会话内保留最近 5 轮，不持久化。
//
// 模型输出一律不可信：所有文本都走 textContent（不拼 HTML），页面标题只用图数据里的值。
// 矛盾对比卡片与主界面底部提示条共用 `renderConflictComparison`。

import { el, TYPE_LABELS } from './util.js';

/** 真 API 模式下的示例问题（与演示脚本无关，只是快捷入口）。 */
const MAX_ROUNDS = 5;

function lampClass(lamp) {
  return lamp === 'green' ? 'lamp-green' : lamp === 'red' ? 'lamp-red' : 'lamp-yellow';
}

function lampLabel(lamp) {
  return lamp === 'green' ? '已复核' : lamp === 'red' ? '有矛盾' : '待复核';
}

/**
 * 两处共用的矛盾对比渲染：问答里的 conflict 卡片与底部红色提示条弹出的卡片。
 * 入参是已经归一化的冲突：
 *   `{ topic, a: { id, title, quote }, b: { id, title, quote } }`
 * 所有文字走 textContent。
 * @param {Array<Object>} conflicts
 * @param {{ onOpenPage?:(id:string)=>void, onViewGraph?:(ids:string[], conflict:Object)=>void, onReview?:(id:string)=>void }} [handlers]
 * @returns {HTMLElement}
 */
export function renderConflictComparison(conflicts, { onOpenPage, onViewGraph, onReview } = {}) {
  const list = (Array.isArray(conflicts) ? conflicts : [conflicts]).filter(Boolean);
  const wrap = el('div', 'conflict-compare');
  list.forEach((conflict, index) => {
    const pair = el('section', 'conflict-pair');
    pair.dataset.conflictIndex = String(index);
    pair.append(el('span', 'card-kicker', '矛盾'));
    pair.append(el('h4', 'card-title', String(conflict.topic || '页面间存在矛盾')));

    for (const side of ['a', 'b']) {
      const item = conflict[side];
      if (!item) continue;
      const row = el('div', 'card-row');
      row.dataset.side = side;
      const page = el('button', 'card-page', String(item.title || item.id || '未知页面'));
      page.type = 'button';
      page.dataset.pageId = item.id || '';
      page.dataset.side = side;
      page.setAttribute('aria-label', `打开矛盾一侧的页面：${item.title || item.id || ''}`);
      page.addEventListener('click', () => onOpenPage?.(item.id));
      row.append(page);
      row.append(el('p', 'card-quote', String(item.quote || '')));
      pair.append(row);
    }

    const actions = el('div', 'card-actions');
    const view = el('button', 'btn btn-primary', '在图中查看');
    view.type = 'button';
    view.dataset.viewGraph = 'true';
    view.setAttribute('aria-label', '在星图上点亮矛盾两侧的页面');
    view.addEventListener('click', () => {
      const ids = [conflict.a?.id, conflict.b?.id].filter(Boolean);
      onViewGraph?.(ids, conflict);
    });
    const review = el('button', 'btn', '去复核');
    review.type = 'button';
    review.dataset.review = conflict.a?.id || '';
    review.setAttribute('aria-label', `打开 ${conflict.a?.title || '页面'} 去复核`);
    review.addEventListener('click', () => onReview?.(conflict.a?.id));
    actions.append(view, review);
    pair.append(actions);
    wrap.append(pair);
  });
  return wrap;
}

/**
 * 创建问答面板。DOM 由 `web/index.html` 提供，这里只负责填充与交互。
 * @param {Object} opts
 * @param {any} opts.api
 * @param {any} opts.bus
 * @param {boolean} [opts.demo]
 * @param {(id:string)=>string} [opts.getTitle]
 * @param {(id:string)=>any} [opts.getNode]
 * @param {(type:string)=>string} [opts.getTypeColor]
 * @param {(ids:string[], opts?:any)=>void} [opts.highlight]
 * @param {()=>void} [opts.clearHighlight]
 * @param {(id:string, opts?:any)=>void} [opts.selectPage]
 * @param {(text:string, kind?:string)=>void} [opts.notify]
 */
export function createAskPanel({
  api,
  bus,
  demo = false,
  getTitle = (id) => id,
  getNode = () => null,
  getTypeColor = () => null,
  highlight = () => {},
  clearHighlight = () => {},
  selectPage = () => {},
  notify = () => {},
}) {
  const root = document.getElementById('ask-panel');
  const log = document.getElementById('ask-log');
  const form = document.getElementById('ask-form');
  const input = document.getElementById('ask-input');
  const send = document.getElementById('ask-send');
  const newBtn = document.getElementById('ask-new');
  const historyBtn = document.getElementById('ask-history');
  const sessionsBox = document.getElementById('ask-sessions');
  const collapseBtn = document.getElementById('ask-collapse');
  const expandBtn = document.getElementById('ask-expand');
  const focusBar = document.getElementById('ask-focus');
  const focusToggle = document.getElementById('ask-focus-toggle');
  const focusTitle = document.getElementById('ask-focus-title');

  let busy = false;
  let activeController = null;
  let rounds = [];
  /** 最近几轮问答（追问时带给模型；只留 3 轮、总字符数有上限）。 */
  let memory = [];
  /** 记忆轮数（默认 16，可从设置里改 8–64）。 */
  let historyRounds = 16;
  let detailPage = null;

  // ── 会话记录状态（历史会话 / 新建会话） ──
  /** 当前会话 id（null = 还没落盘的新会话）。 */
  let sessionId = null;
  /** 当前会话的消息（对服务端是不透明 JSON：{ role:'user', text } / { role:'ai', answer }）。 */
  let sessionMessages = [];
  /** 历史会话列表（元信息）。 */
  let sessionList = [];
  /** 历史弹层是否展开。 */
  let sessionsOpen = false;
  /** 列表是否已拉过（打开面板时先拉一次）。 */
  let sessionsLoaded = false;
  let sessionsLoading = false;
  /** 保存防抖定时器（新消息 ~800ms 后合并写一次，不按 token 写）。 */
  let saveTimer = null;
  /** 保存失败只提醒一次，避免每轮都弹 toast。 */
  let saveErrorNotified = false;
  /** 后端没有这两个接口（旧版本 / 假 API）时静默降级，不弹错误。 */
  let sessionsUnavailable = false;
  /** 每一屏最多渲染多少轮（新会话 5 轮；恢复的历史会话按消息数放宽到 50）。 */
  let roundLimit = MAX_ROUNDS;
  /** 单会话在客户端保留的消息条数上限（服务端同样会裁到 200）。 */
  const MAX_STORED_MESSAGES = 200;
  const SAVE_DEBOUNCE_MS = 800;
  const RESTORE_ROUND_LIMIT = 50;

  // 开屏只留一句「怎么问」的提示：面板标题下方已经写了「只根据知识库回答，并标出依据」，
  // 这里再复述一遍就重复了（顶部语义重复）。
  // 记忆轮数：设置里可改，这里只在启动与切换后读一次；读不到就用 16。
  if (!demo) {
    api
      .settings()
      .then((value) => {
        const rounds = Number(value?.historyRounds);
        if (Number.isFinite(rounds) && rounds >= 1) historyRounds = Math.min(64, Math.trunc(rounds));
        while (memory.length > historyRounds) memory.shift();
      })
      .catch(() => {});
  }

  const hint = el('div', 'ask-hint');
  hint.append(el('p', 'muted', '问题越具体越好：带上页面里出现的名称、编号或关键词，回答会附上出处。'));
  log.replaceChildren(hint);

  // ───────────────────────── 小工具 ─────────────────────────

  function scrollLog() {
    log.scrollTop = log.scrollHeight;
  }

  function setBusy(next) {
    busy = Boolean(next);
    input.disabled = busy;
    send.disabled = busy;
    form.setAttribute('aria-busy', String(busy));
  }

  // ───────────────────────── 会话记录（历史会话 / 新建会话） ─────────────────────────

  function clipText(text, max) {
    const value = String(text ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    if (value.length <= max) return value;
    return `${value.slice(0, Math.max(1, max - 1))}…`;
  }

  /** 标题 = 首个用户问题（截断）；没有就「未命名会话」。 */
  function currentSessionTitle() {
    const first = sessionMessages.find(
      (message) => message?.role === 'user' && typeof message.text === 'string' && message.text.trim() !== '',
    );
    return clipText(first?.text, 40) || '未命名会话';
  }

  function formatSessionTime(iso) {
    const date = new Date(String(iso ?? ''));
    if (Number.isNaN(date.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
    const startOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const dayDiff = Math.round((startOf(new Date()) - startOf(date)) / 86400000);
    if (dayDiff === 0) return `今天 ${clock}`;
    if (dayDiff === 1) return `昨天 ${clock}`;
    if (dayDiff > 1 && dayDiff < 7) return `${dayDiff} 天前 ${clock}`;
    return `${date.getMonth() + 1}月${date.getDate()}日 ${clock}`;
  }

  /**
   * 把答案压成可持久化的形状（渲染需要的字段）；消息体对服务端不透明。
   * @param {any} answer
   */
  function compactAnswer(answer) {
    const basis = normalizeBasisPages(answer?.basis).slice(0, 12);
    const explanation = Array.isArray(answer?.explanation)
      ? answer.explanation.slice(0, 12).map((item) => ({
          text: String(item?.text || '').slice(0, 2000),
          cite: (Array.isArray(item?.cite) ? item.cite : item?.cite ? [item.cite] : [])
            .filter((id) => typeof id === 'string' && id)
            .slice(0, 8),
          ...(item?.kind === 'analogy' || item?.kind === 'grounded' ? { kind: item.kind } : {}),
        }))
      : [];
    const catalog = answer?.catalog && typeof answer.catalog === 'object'
      ? {
          title: String(answer.catalog.title || '').slice(0, 240),
          description: String(answer.catalog.description || '').slice(0, 1200),
          pages: Array.isArray(answer.catalog.pages)
            ? answer.catalog.pages.slice(0, 40).map((page) => (typeof page === 'string' ? page.slice(0, 240) : page))
            : answer.catalog.pages ?? null,
          byType: answer.catalog.byType && typeof answer.catalog.byType === 'object'
            ? Object.fromEntries(Object.entries(answer.catalog.byType).slice(0, 24))
            : {},
        }
      : null;
    const compact = {
      verdict: typeof answer?.verdict === 'string' ? answer.verdict : null,
      steps: Array.isArray(answer?.steps)
        ? answer.steps.slice(0, 12).map((step) => ({
            text: String(step?.text || '').slice(0, 2000),
            cite: (Array.isArray(step?.cite) ? step.cite : step?.cite ? [step.cite] : [])
              .filter((id) => typeof id === 'string' && id)
              .slice(0, 8),
          }))
        : [],
      note: typeof answer?.note === 'string' ? answer.note.slice(0, 2000) : '',
      conflicts: Array.isArray(answer?.conflicts) ? answer.conflicts.slice(0, 6) : [],
      missing: Array.isArray(answer?.missing) ? answer.missing.slice(0, 12) : [],
      tokens: answer?.tokens ?? null,
      basis,
      explanation,
      catalog,
      generalText: typeof answer?.generalText === 'string' ? answer.generalText.slice(0, 6000) : '',
    };
    if (answer?.mode === 'library' || answer?.mode === 'general') compact.mode = answer.mode;
    if (typeof answer?.intent === 'string' || (answer?.intent && typeof answer.intent === 'object')) {
      compact.intent = answer.intent;
    }
    if (typeof answer?.inherited === 'boolean') compact.inherited = answer.inherited;
    return compact;
  }

  function pushSessionUser(text) {
    sessionMessages.push({ role: 'user', text: String(text).slice(0, 4000) });
    while (sessionMessages.length > MAX_STORED_MESSAGES) sessionMessages.shift();
    scheduleSave();
  }

  function pushSessionAnswer(answer) {
    const message = { role: 'ai', answer: compactAnswer(answer) };
    sessionMessages.push(message);
    while (sessionMessages.length > MAX_STORED_MESSAGES) sessionMessages.shift();
    scheduleSave();
    return message;
  }

  function replaceSessionAnswer(previous, answer) {
    const index = previous ? sessionMessages.indexOf(previous) : -1;
    if (index < 0) return pushSessionAnswer(answer);
    const message = { role: 'ai', answer: compactAnswer(answer) };
    sessionMessages[index] = message;
    scheduleSave();
    return message;
  }

  /** 防抖保存：新消息后 ~800ms 合并写一次（token 级别的更新不写盘）。 */
  function scheduleSave() {
    if (demo || sessionsUnavailable || sessionMessages.length === 0) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void flushSessionSave();
    }, SAVE_DEBOUNCE_MS);
  }

  /** 立刻落盘（新建会话 / 关闭前用）：把当前消息 upsert 到服务端。 */
  async function flushSessionSave() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (demo || sessionsUnavailable || sessionMessages.length === 0) return;
    const body = { title: currentSessionTitle(), messages: sessionMessages.slice(-MAX_STORED_MESSAGES) };
    if (sessionId) body.id = sessionId;
    try {
      const result = await api.saveAskSession(body);
      if (result?.session?.id) sessionId = result.session.id;
      saveErrorNotified = false;
      sessionsLoaded = false;
      if (sessionsOpen) void refreshSessionList();
    } catch (error) {
      if (error?.name === 'UnauthorizedError') {
        notify?.('登录状态已失效，请刷新页面', 'bad');
      } else if (error?.status === 404 || error?.status === 405) {
        // 后端还没有 /ask/sessions（旧版本或测试用假 API）：安静降级，别打扰用户。
        sessionsUnavailable = true;
        sessionsLoaded = false;
      } else if (!saveErrorNotified) {
        saveErrorNotified = true;
        notify?.('会话暂时没能保存（历史里看不到这一段）', 'bad');
      }
    }
  }

  function trimRounds() {
    while (rounds.length > roundLimit) {
      const old = rounds.shift();
      old?.remove();
    }
  }

  function snapshotMemory() {
    return memory.map((entry) => ({
      question: String(entry?.question || '').slice(0, 160),
      answer: String(entry?.answer || '').slice(0, 300),
      verdict: entry?.verdict ?? null,
      ...(Array.isArray(entry?.basis) ? { basis: entry.basis.slice(0, 8).map((page) => ({
        id: page.id,
        contentHash: page.contentHash,
      })) } : {}),
    }));
  }

  /** 渲染一条已完成的问答（恢复历史会话用）。 */
  function appendRestoredRound(question, answer, { sessionAnswerMessage = null } = {}) {
    const round = el('div', 'ask-round');
    round.append(el('div', 'msg msg-user', String(question ?? '')));
    const card = el('div', 'msg msg-ai answer');
    const basis = normalizeBasisPages(answer?.basis);
    const roundContext = { history: snapshotMemory(), sessionAnswerMessage, memoryEntry: null };
    renderAnswer(card, { ...(answer ?? {}), basis }, renderBasis(basis, false), {
      question,
      mode: answer?.mode === 'general' ? 'general' : 'library',
      onGeneral: () => void runAsk(question, card, 'general', roundContext),
    });
    round.append(card);
    log.append(round);
    rounds.push(round);
    return roundContext;
  }

  /**
   * 把一条历史会话恢复进 `#ask-log`（同时重建追问记忆，可继续追问）。
   * @param {{ id?:string, title?:string, messages?: any[] }} session
   * @returns {boolean} 是否恢复成功
   */
  function restoreSession(session) {
    const messages = Array.isArray(session?.messages) ? session.messages : [];
    if (messages.length === 0) {
      notify?.('这个会话还没有内容', 'info');
      return false;
    }
    if (activeController) {
      activeController.abort();
      activeController = null;
      setBusy(false);
    }
    rounds = [];
    memory = [];
    sessionMessages = [];
    sessionId = session?.id ?? null;
    log.replaceChildren();

    let pendingQuestion = null;
    let rendered = 0;
    for (const message of messages) {
      if (message?.role === 'user') {
        pendingQuestion = String(message.text ?? '');
        sessionMessages.push({ role: 'user', text: pendingQuestion });
        continue;
      }
      if (message?.role === 'ai' && message.answer && pendingQuestion !== null) {
        const stored = { role: 'ai', answer: message.answer };
        appendRestoredRound(pendingQuestion, message.answer, { sessionAnswerMessage: stored });
        sessionMessages.push(stored);
        remember(pendingQuestion, message.answer);
        rendered += 1;
        pendingQuestion = null;
      }
    }
    // 落单的用户消息（上次在等答案时刷新了页面）也要显示出来。
    if (pendingQuestion !== null) {
      const round = el('div', 'ask-round');
      round.append(el('div', 'msg msg-user', pendingQuestion));
      log.append(round);
      rounds.push(round);
      rendered += 1;
    }
    if (rendered === 0) {
      log.replaceChildren(hint);
      sessionMessages = [];
      sessionId = null;
      return false;
    }
    while (sessionMessages.length > MAX_STORED_MESSAGES) sessionMessages.shift();
    roundLimit = Math.min(RESTORE_ROUND_LIMIT, Math.max(MAX_ROUNDS, rendered));
    trimRounds();
    if (rendered > roundLimit) {
      log.prepend(el('p', 'ai-sessions-note', `更早的 ${rendered - roundLimit} 轮没有显示（可用「历史会话」重新查看）。`));
    }
    scrollLog();
    return true;
  }

  async function removeSession(id) {
    const target = sessionList.find((item) => item.id === id) ?? null;
    try {
      await api.deleteAskSession(id);
      sessionList = sessionList.filter((item) => item.id !== id);
      // 删掉的是当前正在聊的会话：之后的消息会另存成新会话。
      if (sessionId === id) sessionId = null;
      renderSessionList();
      notify?.(target?.title ? `已删除会话：${clipText(target.title, 24)}` : '已删除会话', 'info');
    } catch (error) {
      if (error?.name === 'UnauthorizedError') notify?.('登录状态已失效，请刷新页面', 'bad');
      else notify?.(`删除会话失败：${error?.message || '未知错误'}`, 'bad');
    }
  }

  async function openHistorySession(id) {
    if (!id) return;
    try {
      const result = await api.askSession(id);
      const session = result?.session;
      if (!session) throw new Error('会话不存在');
      if (!restoreSession(session)) return;
      setSessionsOpen(false);
      notify?.(`已恢复会话：${clipText(session.title || currentSessionTitle(), 24)}`, 'info');
    } catch (error) {
      if (error?.name === 'UnauthorizedError') notify?.('登录状态已失效，请刷新页面', 'bad');
      else notify?.(`恢复会话失败：${error?.message || '未知错误'}`, 'bad');
    }
  }

  /** 渲染历史会话弹层（loading / 演示模式 / 失败 / 空态 / 列表）。 */
  function renderSessionList(state = {}) {
    if (!sessionsBox) return;
    sessionsBox.replaceChildren();

    const head = el('div', 'ai-sessions-head');
    head.append(el('h4', null, '历史会话'));
    const close = el('button', 'icon-btn', '关闭');
    close.type = 'button';
    close.dataset.sessionsClose = 'true';
    close.setAttribute('aria-label', '关闭历史会话');
    close.addEventListener('click', () => {
      setSessionsOpen(false);
      historyBtn?.focus();
    });
    head.append(close);
    sessionsBox.append(head);

    if (state.loading) {
      sessionsBox.append(el('p', 'ai-sessions-empty', '正在读取历史会话…'));
      return;
    }
    if (demo) {
      sessionsBox.append(el('p', 'ai-sessions-empty', '演示模式不保存会话记录：这里的提问不会留下历史。'));
      return;
    }
    if (sessionsUnavailable) {
      sessionsBox.append(el('p', 'ai-sessions-empty', '当前后端不支持历史会话，只保留本页内的问答记录。'));
      return;
    }
    if (state.failed) {
      sessionsBox.append(el('p', 'ai-sessions-empty', '历史会话读取失败，稍后再试。'));
      return;
    }
    if (!sessionList.length) {
      sessionsBox.append(el('p', 'ai-sessions-empty', '还没有历史会话。提问后会自动保存在这里。'));
      return;
    }

    const list = el('ul', 'ai-session-list');
    for (const item of sessionList) {
      const row = el('li', 'ai-session-row');
      row.dataset.sessionId = item.id;
      const isCurrent = item.id === sessionId;
      if (isCurrent) row.classList.add('is-current');

      const open = el('button', 'ai-session-open');
      open.type = 'button';
      open.dataset.sessionOpen = item.id;
      open.setAttribute('aria-label', `恢复会话：${item.title || '未命名会话'}`);
      const titleLine = el('span', 'ai-session-title-line');
      titleLine.append(el('span', 'ai-session-title', item.title || '未命名会话'));
      if (isCurrent) titleLine.append(el('span', 'ai-session-badge', '当前'));
      const when = formatSessionTime(item.updatedAt);
      const meta = `${when ? `${when} · ` : ''}${Number(item.count) || 0} 条`;
      open.append(titleLine, el('span', 'ai-session-meta', meta));
      open.addEventListener('click', () => {
        void openHistorySession(item.id);
      });

      const del = el('button', 'icon-btn ai-session-del', '×');
      del.type = 'button';
      del.dataset.sessionDel = item.id;
      del.title = '删除这个会话';
      del.setAttribute('aria-label', `删除会话：${item.title || '未命名会话'}`);
      del.addEventListener('click', (event) => {
        event.stopPropagation();
        void removeSession(item.id);
      });

      row.append(open, del);
      list.append(row);
    }
    sessionsBox.append(list);
  }

  async function refreshSessionList() {
    if (!sessionsBox) return;
    if (demo) {
      sessionList = [];
      sessionsLoaded = true;
      renderSessionList();
      return;
    }
    if (sessionsLoading) return;
    sessionsLoading = true;
    renderSessionList({ loading: true });
    try {
      const result = await api.askSessions();
      sessionList = Array.isArray(result?.sessions) ? result.sessions : [];
      sessionsLoaded = true;
      renderSessionList();
    } catch (error) {
      sessionList = [];
      sessionsLoaded = false;
      if (error?.status === 404 || error?.status === 405) sessionsUnavailable = true;
      renderSessionList({ failed: true });
    } finally {
      sessionsLoading = false;
    }
  }

  /** 打开 / 关闭历史会话弹层，并同步 aria-expanded。 */
  function setSessionsOpen(open) {
    if (!sessionsBox || !historyBtn) return;
    const next = Boolean(open);
    sessionsOpen = next;
    sessionsBox.hidden = !next;
    historyBtn.setAttribute('aria-expanded', String(next));
    if (!next) return;
    if (sessionsLoaded) renderSessionList();
    else void refreshSessionList();
  }

  /** 「新建会话」= 归档当前会话 → 清空记录与上下文 → 聚焦输入框（不删历史）。 */
  async function startNewSession() {
    if (activeController) {
      activeController.abort();
      activeController = null;
      setBusy(false);
    }
    const archived = sessionMessages.length > 0;
    if (archived) await flushSessionSave();
    sessionMessages = [];
    sessionId = null;
    rounds = [];
    memory = [];
    roundLimit = MAX_ROUNDS;
    saveErrorNotified = false;
    log.replaceChildren(hint);
    clearHighlight();
    setSessionsOpen(false);
    input?.focus({ preventScroll: true });
    if (archived) {
      const message = demo
        ? '已新建会话（演示模式不保存历史）'
        : sessionsUnavailable
          ? '已新建会话（后端不支持历史会话，上一段未保存）'
          : '已新建会话，上一段已存入历史';
      notify?.(message, 'info');
      sessionsLoaded = false;
    }
  }

  function currentFocus() {
    if (!detailPage || !focusToggle?.checked) return [];
    return [detailPage.id];
  }

  function citeChip(id) {
    const title = getTitle(id);
    const node = getNode(id);
    const chip = el('button', 'cite');
    chip.type = 'button';
    chip.dataset.cite = id;
    chip.title = `${title} · ${TYPE_LABELS[node?.type] || node?.type || '页面'}`;
    chip.setAttribute('aria-label', `打开引用页面：${title}`);
    const dot = el('span', 'dot');
    // 出处 chip 的圆点用页面类型色（主题已退役），title 里也只拼类型标签。
    const color = node?.type ? getTypeColor(node.type) : null;
    if (color) dot.style.background = color;
    chip.append(dot, document.createTextNode(title));
    chip.addEventListener('click', () => selectPage(id, { source: 'ask-cite', openDetail: true, focus: true }));
    return chip;
  }

  function normalizeBasisPages(pages) {
    return (Array.isArray(pages) ? pages : [])
      .filter((page) => page && typeof page.id === 'string')
      .map((page) => {
        const node = getNode(page.id);
        return {
          id: page.id,
          title: String(page.title || node?.title || page.id),
          type: page.type || node?.type || '',
          lamp: page.lamp || node?.lamp || 'yellow',
          label: String(page.label || node?.label || ''),
          sections: (Array.isArray(page.sections) ? page.sections : []).filter(Boolean).map(String),
          ...(typeof page.contentHash === 'string' && page.contentHash ? { contentHash: page.contentHash } : {}),
          ...(typeof page.inherited === 'boolean' ? { inherited: page.inherited } : {}),
          ...(typeof page.inheritedFrom === 'boolean' ? { inheritedFrom: page.inheritedFrom } : {}),
        };
      });
  }

  function renderBasis(pages, rewritten, metadata = {}) {
    const box = el('section', 'basis');
    box.append(el('div', 'basis-title', `依据（${pages.length}）`));
    if (rewritten) box.append(el('div', 'rewritten', '已改写关键词重新检索'));
    const intent = typeof metadata?.intent === 'string'
      ? metadata.intent
      : metadata?.intent?.label || metadata?.intent?.name || '';
    if (intent) box.append(el('div', 'basis-intent', `检索意图：${String(intent)}`));
    if (metadata?.inherited === true) box.append(el('div', 'basis-inherited', '包含继承的依据页面'));
    const list = el('div', 'basis-list');
    for (const page of pages) {
      const row = el('button', 'basis-item');
      row.type = 'button';
      row.dataset.pageId = page.id;
      row.setAttribute('aria-label', `打开依据页面：${page.title}（${lampLabel(page.lamp)}）`);
      row.append(el('span', `lamp ${lampClass(page.lamp)}`));
      row.append(el('span', 'basis-name', page.title));
      if (page.type) row.append(el('span', 'basis-type', TYPE_LABELS[page.type] || page.type));
      if (page.label) row.append(el('span', 'basis-state', page.label));
      if (page.inherited === true || page.inheritedFrom === true) {
        row.append(el('span', 'basis-inherited-mark', '继承'));
      }
      if (page.sections.length) row.append(el('span', 'basis-section', page.sections.join(' / ')));
      row.addEventListener('click', () => selectPage(page.id, { source: 'ask-basis', openDetail: true, focus: true }));
      list.append(row);
    }
    if (!pages.length) list.append(el('p', 'basis-empty muted', '没有检索到相关页面。'));
    box.append(list);
    return box;
  }

  function renderMissing(title, items) {
    if (!Array.isArray(items) || !items.length) return null;
    const box = el('div', 'suggest');
    box.append(el('div', 'suggest-title', title));
    const list = el('ul');
    for (const item of items) list.append(el('li', null, String(item)));
    box.append(list);
    return box;
  }

  function renderTokens(tokens) {
    if (!tokens) return null;
    const inputTokens = Number(tokens.input) || 0;
    const outputTokens = Number(tokens.output) || 0;
    return el(
      'div',
      'tokens',
      `tokens：输入 ${inputTokens} / 输出 ${outputTokens}（合计 ${inputTokens + outputTokens}）`,
    );
  }

  function normalizeConflicts(list) {
    const out = [];
    for (const item of Array.isArray(list) ? list : []) {
      if (!item) continue;
      const a = item.a || {};
      const b = item.b || {};
      out.push({
        topic: String(item.topic || '页面间存在矛盾'),
        a: { id: a.id, title: String(a.title || getTitle(a.id || '')), quote: String(a.quote || '') },
        b: { id: b.id, title: String(b.title || getTitle(b.id || '')), quote: String(b.quote || '') },
      });
    }
    return out;
  }

  // ───────────────────────── 结论渲染 ─────────────────────────

  function citeIds(value) {
    const values = Array.isArray(value) ? value : value ? [value] : [];
    return values
      .map((item) => (typeof item === 'string' ? item : item?.id))
      .filter((id) => typeof id === 'string' && id);
  }

  function renderStepList(steps, { ordered = true, explanation = false } = {}) {
    const listEl = el(ordered ? 'ol' : 'div', ordered ? 'steps' : 'explanation-list');
    const list = (Array.isArray(steps) ? steps : []).slice(0, 12);
    for (const step of list) {
      const row = el(ordered ? 'li' : 'p', explanation ? 'explanation-item' : '');
      row.append(el('span', explanation ? 'explanation-text' : 'step-text', String(step?.text || '')));
      if (step?.kind === 'analogy') row.append(el('span', 'analogy-badge', '类比'));
      const cites = citeIds(step?.cite).slice(0, 8);
      if (cites.length) {
        const box = el('div', 'cites');
        for (const id of cites) box.append(citeChip(id));
        row.append(box);
      }
      listEl.append(row);
    }
    return listEl;
  }

  function renderSteps(steps) {
    return renderStepList(steps, { ordered: true });
  }

  function renderExplanation(items) {
    return renderStepList(items, { ordered: false, explanation: true });
  }

  function renderCatalog(catalog) {
    if (!catalog || typeof catalog !== 'object') return null;
    const section = el('section', 'catalog-summary');
    section.append(el('div', 'catalog-title', String(catalog.title || '知识库目录')));
    if (catalog.description) section.append(el('p', 'catalog-description', String(catalog.description)));

    const stats = el('div', 'catalog-stats');
    const pageCount = typeof catalog.pages === 'number'
      ? catalog.pages
      : Array.isArray(catalog.pages)
        ? catalog.pages.length
        : Number(catalog.pages?.total ?? catalog.pages?.count);
    if (Number.isFinite(pageCount)) stats.append(el('span', 'catalog-stat', `页面 ${pageCount}`));
    const byType = catalog.byType && typeof catalog.byType === 'object' ? catalog.byType : {};
    for (const [type, count] of Object.entries(byType).slice(0, 24)) {
      const numeric = Number(count);
      const label = TYPE_LABELS[type] || type;
      stats.append(el('span', 'catalog-stat', `${label} ${Number.isFinite(numeric) ? numeric : String(count)}`));
    }
    if (stats.childNodes.length) section.append(stats);
    return section;
  }

  function markdownCitationLine(text, value, basis) {
    const citations = citeIds(value).map((id) => {
      const page = basis.find((item) => item.id === id);
      return `${page?.title || getTitle(id)} (${id})`;
    });
    return citations.length ? `${text}（依据：${citations.join('、')}）` : text;
  }

  function answerMarkdown(question, answer) {
    const basis = normalizeBasisPages(answer?.basis);
    const lines = [`# ${String(question || '问答结果')}`];
    if (answer?.mode === 'general') {
      lines.push('', '> 通用知识回答：未经本知识库核验，请自行核对。');
    }
    if (answer?.generalText) {
      lines.push('', '## 通用知识解释', '', String(answer.generalText));
    } else if (Array.isArray(answer?.explanation) && answer.explanation.length) {
      lines.push('', '## 解释', '');
      for (const item of answer.explanation) lines.push(markdownCitationLine(String(item?.text || ''), item?.cite, basis));
    } else if (Array.isArray(answer?.steps) && answer.steps.length) {
      lines.push('', '## 答案', '');
      for (const step of answer.steps) lines.push(`- ${markdownCitationLine(String(step?.text || ''), step?.cite, basis)}`);
    }
    if (answer?.catalog) {
      lines.push('', `## ${String(answer.catalog.title || '知识库目录')}`);
      if (answer.catalog.description) lines.push('', String(answer.catalog.description));
      const count = typeof answer.catalog.pages === 'number'
        ? answer.catalog.pages
        : Array.isArray(answer.catalog.pages)
          ? answer.catalog.pages.length
          : Number(answer.catalog.pages?.total ?? answer.catalog.pages?.count);
      if (Number.isFinite(count)) lines.push('', `页面：${count}`);
      for (const [type, value] of Object.entries(answer.catalog.byType || {})) {
        lines.push(`- ${TYPE_LABELS[type] || type}：${String(value)}`);
      }
    }
    if (basis.length) {
      lines.push('', '## 依据页面');
      for (const page of basis) lines.push(`- ${page.title} (${page.id})`);
    }
    if (answer?.note) lines.push('', '## 说明', '', String(answer.note));
    if (Array.isArray(answer?.conflicts) && answer.conflicts.length) {
      lines.push('', '## 页面矛盾');
      for (const conflict of answer.conflicts) {
        lines.push('', `### ${String(conflict?.topic || '页面间存在矛盾')}`);
        for (const side of ['a', 'b']) {
          const item = conflict?.[side];
          if (!item) continue;
          lines.push(`- ${String(item.title || item.id || '未知页面')} (${String(item.id || '')})：${String(item.quote || '')}`);
        }
      }
    }
    return lines.join('\n');
  }

  async function copyAnswerMarkdown(text) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch { /* use the local clipboard fallback below */ }
    const area = el('textarea', 'ask-copy-shim');
    area.value = text;
    area.setAttribute('readonly', 'readonly');
    area.style.position = 'fixed';
    area.style.left = '-9999px';
    document.body.append(area);
    area.focus();
    area.select();
    let copied = false;
    try { copied = Boolean(document.execCommand?.('copy')); } catch { copied = false; }
    area.remove();
    return copied;
  }

  /**
   * 把答案渲染进卡片；`basisEl` 是 basis 事件先渲染好的「依据」块（保留在答案下方）。
   * @param {HTMLElement} card
   * @param {any} answer
   * @param {HTMLElement|null} basisEl
   */
  function renderAnswer(card, answer, basisEl, { question = '', mode = 'library', onGeneral = null } = {}) {
    const isGeneral = mode === 'general' || answer?.mode === 'general' || typeof answer?.generalText === 'string';
    const verdict = ['ok', 'insufficient', 'conflict', 'not_found'].includes(answer?.verdict)
      ? answer.verdict
      : 'insufficient';
    card.className = `msg msg-ai answer is-${verdict}${isGeneral ? ' is-general' : ''}`;
    card.replaceChildren();

    if (isGeneral) card.append(el('div', 'answer-mode-label', '通用知识解释 · 未经本知识库核验'));
    if (answer?.intent) {
      const intent = typeof answer.intent === 'string'
        ? answer.intent
        : answer.intent?.label || answer.intent?.name || answer.intent?.type || '';
      if (intent) card.append(el('div', 'answer-intent', `意图：${String(intent)}`));
    }

    if (isGeneral && answer?.generalText) {
      const general = el('p', 'general-text', String(answer.generalText));
      card.append(general);
    } else if (Array.isArray(answer?.explanation) && answer.explanation.length) {
      card.append(renderExplanation(answer.explanation));
    }

    const catalog = renderCatalog(answer?.catalog);
    if (catalog) card.append(catalog);

    if (!isGeneral && verdict === 'insufficient') {
      card.classList.add('is-refusal');
      card.append(el('div', 'verdict', '资料不足，无法判断'));
      // 服务端给了说明就不再重复一句；没给时补一句解释。
      if (!answer?.note) card.append(el('p', 'answer-note', '依据页面不足以给出可引用的结论，不做猜测。'));
      clearHighlight();
    } else if (verdict === 'conflict') {
      card.classList.add('is-conflict');
      card.append(el('div', 'verdict', '资料里有一处矛盾'));
    } else if (verdict === 'not_found') {
      card.classList.add('is-notfound');
      card.append(el('div', 'verdict', '没检索到相关页面'));
      clearHighlight();
    }

    const hasExplanation = Array.isArray(answer?.explanation) && answer.explanation.length > 0;
    if ((verdict === 'ok' || verdict === 'conflict') && Array.isArray(answer?.steps) && answer.steps.length) {
      card.append(renderSteps(answer.steps));
    } else if ((verdict === 'ok' || verdict === 'conflict') && !hasExplanation && !answer?.generalText) {
      card.append(el('p', 'answer-note muted', '没有可引用的步骤。'));
    }

    if (verdict === 'conflict') {
      const conflicts = normalizeConflicts(answer?.conflicts);
      if (conflicts.length) {
        card.append(
          renderConflictComparison(conflicts, {
            onOpenPage: (id) => selectPage(id, { source: 'ask-conflict', openDetail: true, focus: true }),
            onViewGraph: (ids) => highlight(ids, { fit: true }),
            onReview: (id) => selectPage(id, { source: 'ask-conflict', openDetail: true, focus: true }),
          }),
        );
      }
    }

    if (answer?.note) card.append(el('p', 'answer-note', String(answer.note)));

    if (!isGeneral && verdict === 'insufficient') {
      const missing = renderMissing('建议补充以下资料后再问：', answer?.missing);
      if (missing) card.append(missing);
      else card.append(el('p', 'answer-note muted', '补充相关原始资料后重新提问。'));
    } else if (!isGeneral && verdict === 'not_found') {
      const missing = renderMissing('可以先导入这些资料：', answer?.missing);
      card.append(
        missing ||
          (() => {
            const box = el('div', 'suggest');
            box.append(el('div', 'suggest-title', '可以先导入与问题相关的原始资料，再重新提问。'));
            return box;
          })(),
      );
    }

    const tokens = renderTokens(answer?.tokens);
    if (tokens) card.append(tokens);

    if (basisEl) card.append(basisEl);

    const actions = el('div', 'answer-actions');
    const copy = el('button', 'btn btn-sm answer-copy', '复制 Markdown');
    copy.type = 'button';
    copy.dataset.copyAnswer = 'true';
    copy.setAttribute('aria-label', '复制完整问答 Markdown，包含引用与依据页');
    copy.addEventListener('click', async () => {
      const copied = await copyAnswerMarkdown(answerMarkdown(question, answer));
      notify?.(copied ? '已复制问答 Markdown' : '无法访问剪贴板，请选择并复制答案内容', copied ? 'info' : 'bad');
    });
    actions.append(copy);
    if (!isGeneral && ['insufficient', 'not_found'].includes(verdict) && onGeneral) {
      const general = el('button', 'btn btn-sm ask-general', '用通用知识解释');
      general.type = 'button';
      general.dataset.askGeneral = 'true';
      general.setAttribute('aria-label', '保留原问题，改用通用知识解释');
      general.addEventListener('click', () => onGeneral());
      actions.append(general);
    }
    if (actions.childNodes.length) card.append(actions);

    // 矛盾两侧的依据行标红，和卡片呼应。
    for (const conflict of normalizeConflicts(answer?.conflicts)) {
      for (const side of [conflict.a, conflict.b]) {
        if (!side?.id) continue;
        for (const row of card.querySelectorAll(`.basis-item[data-page-id="${cssEscape(side.id)}"]`)) {
          row.classList.add('is-conflict');
        }
      }
    }
  }

  function cssEscape(value) {
    if (typeof CSS !== 'undefined' && CSS.escape) return CSS.escape(String(value));
    return String(value).replace(/["\\]/g, '\\$&');
  }

  function renderError(card, info, retry) {
    card.className = 'msg msg-ai is-error';
    card.replaceChildren();
    card.append(el('div', 'verdict', '问答失败'));
    card.append(el('p', 'error-message', String(info?.message || '未知错误')));
    if (info?.code) card.append(el('div', 'error-code', `错误码：${info.code}`));
    if (info?.retryable !== false && typeof retry === 'function') {
      const button = el('button', 'btn retry', '重试');
      button.type = 'button';
      button.dataset.retry = 'true';
      button.setAttribute('aria-label', '重试这次提问');
      button.addEventListener('click', () => retry());
      card.append(button);
    }
  }

  // ───────────────────────── 提问 ─────────────────────────

  function newRound(question) {
    const round = el('div', 'ask-round');
    const user = el('div', 'msg msg-user', question);
    const card = el('div', 'msg msg-ai is-pending');
    const pending = el('div', 'pending-text', '正在检索相关页面…');
    card.append(pending);
    round.append(user, card);
    log.append(round);
    rounds.push(round);
    while (rounds.length > roundLimit) {
      const old = rounds.shift();
      old?.remove();
    }
    scrollLog();
    return card;
  }

  function resetCard(card, text = '正在检索相关页面…') {
    card.className = 'msg msg-ai is-pending';
    const pending = el('div', 'pending-text', text);
    card.replaceChildren(pending);
    return pending;
  }

  async function runAsk(question, card, mode = 'library', roundContext = null) {
    if (activeController) activeController.abort();
    const controller = new AbortController();
    activeController = controller;
    setBusy(true);

    const requestMode = mode === 'general' ? 'general' : 'library';
    const history = roundContext?.history || snapshotMemory();
    let pending = resetCard(card, requestMode === 'general' ? '正在整理通用知识解释…' : '正在检索相关页面…');
    let basisPages = [];
    let basisEl = null;
    let finalAnswer = null;
    let answerMessage = null;
    let errorPayload = null;

    // 通用解释复用同一轮：保留原答案消息的位置，成功后替换，避免恢复会话时出现两条 AI 消息。
    const generalContext = roundContext ?? { history, sessionAnswerMessage: null, memoryEntry: null };
    const openGeneral = () => {
      void runAsk(question, card, 'general', generalContext);
    };

    const handleBasis = (payload) => {
      if (payload?.intent === 'general' || requestMode === 'general') return;
      basisPages = normalizeBasisPages(payload?.pages);
      if (pending) {
        pending.textContent = basisPages.length
          ? `正在阅读 ${basisPages.length} 页…`
          : '正在检索相关页面…';
      }
      if (basisPages.length) highlight(basisPages.map((page) => page.id), { fit: true });
      else clearHighlight();
      basisEl = renderBasis(basisPages, payload?.rewritten === true, {
        intent: payload?.intent,
        inherited: payload?.inherited,
      });
      card.append(basisEl);
      scrollLog();
    };

    const handleAnswer = (payload) => {
      const basis = normalizeBasisPages(
        Array.isArray(payload?.basis) && payload.basis.length ? payload.basis : basisPages,
      );
      finalAnswer = { ...payload, basis, mode: requestMode };
      if (!basisEl && basis.length) basisEl = renderBasis(basis, false);
      renderAnswer(card, finalAnswer, basisEl, {
        question,
        mode: requestMode,
        onGeneral: openGeneral,
      });
      pending = null;
      scrollLog();
      // 答案到手才把这一轮写进会话记录（失败的轮次不落盘）。
      if (requestMode === 'general' && generalContext.sessionAnswerMessage) {
        answerMessage = replaceSessionAnswer(generalContext.sessionAnswerMessage, finalAnswer);
        generalContext.sessionAnswerMessage = answerMessage;
      } else {
        answerMessage = pushSessionAnswer(finalAnswer);
        generalContext.sessionAnswerMessage = answerMessage;
      }
    };

    try {
      const result = await api.askStream(question, {
        mode: requestMode,
        focus: requestMode === 'general' ? [] : currentFocus(),
        history,
        signal: controller.signal,
        onEvent: (event, payload) => {
          if (event === 'basis') handleBasis(payload);
          else if (event === 'answer') handleAnswer(payload);
          else if (event === 'error') errorPayload = payload;
        },
      });
      if (result?.error) errorPayload = result.error;
      else if (result?.answer && !finalAnswer) handleAnswer(result.answer);

      if (finalAnswer && !errorPayload) remember(question, finalAnswer);
      if (errorPayload && !finalAnswer) {
        renderError(card, errorPayload, () => runAsk(question, card, requestMode, roundContext));
      } else if (!finalAnswer) {
        renderError(
          card,
          { message: '没有收到答案，请重试。', retryable: true },
          () => runAsk(question, card, requestMode, roundContext),
        );
      }
    } catch (error) {
      if (error?.name === 'AbortError') return;
      if (error?.name === 'UnauthorizedError') {
        notify?.('登录状态已失效，请刷新页面', 'bad');
      }
      renderError(
        card,
        { message: error?.message || '问答请求失败', code: error?.code, retryable: error?.retryable !== false },
        () => runAsk(question, card, requestMode, roundContext),
      );
    } finally {
      if (activeController === controller) {
        activeController = null;
        setBusy(false);
      }
      scrollLog();
    }
  }

  /**
   * 记一轮问答给后续追问用：只留问题 + 结论摘要（不塞整段答案，避免上下文膨胀）。
   * @param {string} question
   * @param {any} answer
   */
  function remember(question, answer) {
    if (answer?.mode === 'general') return;
    const lines = Array.isArray(answer?.explanation) && answer.explanation.length
      ? answer.explanation.map((item) => String(item?.text || ''))
      : Array.isArray(answer?.steps)
        ? answer.steps.map((step) => String(step?.text || ''))
        : [];
    const summary = [answer?.note || '', ...lines].filter(Boolean).join('；').slice(0, 300);
    const basis = [];
    for (const page of normalizeBasisPages(answer?.basis)) {
      if (!page.id || basis.some((item) => item.id === page.id)) continue;
      basis.push({ id: page.id, ...(page.contentHash ? { contentHash: page.contentHash } : {}) });
      if (basis.length >= 8) break;
    }
    memory.push({
      question: String(question || '').slice(0, 160),
      answer: summary,
      verdict: answer?.verdict || null,
      ...(basis.length ? { basis } : {}),
    });
    while (memory.length > historyRounds) memory.shift();
  }

  async function ask(question) {
    const text = String(question || '').trim();
    if (!text || busy) return;
    pushSessionUser(text);
    const card = newRound(text);
    await runAsk(text, card);
  }

  // ───────────────────────── 焦点开关 / 预设 / 清空 ─────────────────────────

  function updateFocusBar() {
    if (!focusBar || !focusToggle) return;
    if (detailPage) {
      focusBar.hidden = false;
      if (focusTitle) focusTitle.textContent = detailPage.title;
    } else {
      focusBar.hidden = true;
      focusToggle.checked = false;
    }
  }

  bus?.on('page:rendered', ({ page }) => {
    if (!page) return;
    detailPage = { id: page.id, title: page.title };
    updateFocusBar();
  });
  bus?.on('page:close', () => {
    detailPage = null;
    updateFocusBar();
  });


  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const question = input.value;
    if (!question.trim() || busy) return;
    input.value = '';
    ask(question);
  });

  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    form.requestSubmit();
  });
  input.addEventListener('input', () => {
    // 单行高度起步，最多 4 行，超出后内部滚动。
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 96) + 'px';
  });

  // 收起 / 展开 AI 会话：只动 body 的 class，栅格跟着变，图会自动 ResizeObserver 重算
  function setCollapsed(collapsed) {
    document.body.classList.toggle('ai-collapsed', collapsed);
    collapseBtn?.setAttribute('aria-expanded', String(!collapsed));
    expandBtn?.setAttribute('aria-expanded', String(collapsed));
    if (collapsed) collapseBtn?.blur();
    else setTimeout(() => input?.focus({ preventScroll: true }), 60);
  }
  collapseBtn?.addEventListener('click', () => setCollapsed(true));
  expandBtn?.addEventListener('click', () => setCollapsed(false));
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && document.body.classList.contains('ai-collapsed') === false && event.target === document.body) {
      /* 不抢 Esc：Esc 留给图谱取消选中 */
    }
  });

  // 历史会话弹层：Esc 或点弹层外部关闭（Esc 用捕获阶段，先于星图取消选中）。
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || !sessionsOpen) return;
      event.stopPropagation();
      setSessionsOpen(false);
      historyBtn?.focus();
    },
    true,
  );
  document.addEventListener('pointerdown', (event) => {
    if (!sessionsOpen) return;
    const target = event.target;
    if (sessionsBox?.contains(target) || historyBtn?.contains(target)) return;
    setSessionsOpen(false);
  });

  newBtn?.addEventListener('click', () => {
    void startNewSession();
  });
  historyBtn?.addEventListener('click', () => {
    setSessionsOpen(!sessionsOpen);
  });

  // 面板一打开先拉一次历史列表（弹层展开时直接用缓存，避免点开才转圈）。
  void refreshSessionList();

  return {
    ask,
    element: root,
    newSession: startNewSession,
    openHistory: () => setSessionsOpen(true),
    closeHistory: () => setSessionsOpen(false),
    restoreHistory: (id) => openHistorySession(id),
    get busy() {
      return busy;
    },
    get rounds() {
      return rounds.length;
    },
    get sessionId() {
      return sessionId;
    },
    get sessions() {
      return sessionList.slice();
    },
  };
}
