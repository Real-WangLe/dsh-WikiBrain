// 待确认队列（B2b）。挂载点：`#review-mount`（左侧「待确认」）。
//
// 约定 §3.7 LintResult / §6：
//   - 打开面板：先用缓存 / 上次结果立刻上屏（快），同时**后台静默重跑一次 lint**，
//     回来后整表替换（列表、计数与文档的实时状态对齐）。列表不清空、不抢滚动、不拦按钮。
//   - 按级别分组：待办（todo）/ 错误（error）/ 提示（hint），顶部显示 summary 计数。
//   - 点条目（整行，行内按钮除外）→ 在右侧「文档内容」面板（docViewer）看页面正文，
//     再点同一条关闭、点另一条直接切换；正文里保留「标记已复核 / 在详情里打开」。
//   - **复核**：行内「复核」= 直接复核这一页（不再只是打开文档）；复核人姓名只在第一次问
//     （就地小对话框，存 localStorage），之后一次点击就直接完成。失败 / 缺名字都就地提示。
//   - 打开某页文档拿到 `/page` 的实时 trust 后，与列表快照比对，不一致就地校正该行徽标
//     （不再出现「文档说已复核、列表说未复核」）。
//   - 忽略只在本会话内生效（sessionStorage `wiki-brain:ignored`，按 `check + id` 记），可一键恢复。
//   - 冲突条目可展开两边的 claim / theirs（复用 B2a 导出的 `renderConflictComparison`）。
//   - 深度检查 `POST /lint { deep: true }` 只展示建议，**不提供**一键写入；每条建议可
//     「复制修复指令」给 DSH 的 Agent 执行（剪贴板不可用时降级成可全选的文本弹层）。
//   - `?demo=1` 走 demo-data.js 的假结果，不发请求。

import { el, formatAt, debounce } from './util.js';
import { renderMarkdown } from './markdown.js';
import { renderConflictComparison } from './ask.js';

const IGNORED_KEY = 'wiki-brain:ignored';
const REVIEWER_KEY = 'wiki-brain:reviewer';

/** 复核人名字（页面操作面板存过就直接用）。 */
function readReviewer() {
  try {
    return localStorage.getItem(REVIEWER_KEY) || '';
  } catch {
    return '';
  }
}

/** @param {string} name */
function writeReviewer(name) {
  try {
    localStorage.setItem(REVIEWER_KEY, name);
  } catch {
    /* 隐私模式下不可写 */
  }
}

const CHECK_LABELS = {
  'missing-type': '缺类型',
  'missing-title': '缺标题',
  'missing-description': '缺描述',
  'dead-link': '死链',
  orphan: '孤页',
  unverified: '未复核',
  stale: '已过期',
  'hash-mismatch': '正文被修改',
  'deprecated-linked': '退役页仍被引用',
  'missing-source-file': '原始资料缺失',
  'index-drift': '索引不一致',
  conflict: '页面矛盾',
};

/** 写 `verified` 之后这类待办应该消失（信任类：未复核 / 已过期 / 正文被改）。 */
const REVIEWABLE_CHECKS = new Set(['unverified', 'stale', 'hash-mismatch']);

/** 「页面矛盾」：批量操作默认跳过，需逐条确认。 */
function isConflictFinding(finding) {
  return finding?.check === 'conflict';
}

function isReviewableFinding(finding) {
  return Boolean(finding?.id) && REVIEWABLE_CHECKS.has(finding?.check);
}

const LEVELS = [
  { level: 'todo', label: '待办', lamp: 'lamp-yellow' },
  { level: 'error', label: '错误', lamp: 'lamp-red' },
  { level: 'hint', label: '提示', lamp: '' },
];

function readIgnored() {
  try {
    const raw = sessionStorage.getItem(IGNORED_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(list) ? list.filter((item) => typeof item === 'string') : []);
  } catch {
    return new Set();
  }
}

function writeIgnored(set) {
  try {
    sessionStorage.setItem(IGNORED_KEY, JSON.stringify([...set]));
  } catch {
    /* 隐私模式下不可写，忽略 */
  }
}

function keyOf(finding) {
  return `${finding.check || ''}|${finding.id || ''}`;
}

export function createReviewPanel({
  api,
  bus,
  demo = false,
  docViewer = null,
  getTitle = (id) => id,
  selectPage = () => {},
  highlight = () => {},
  closeNav = () => {},
  notify = () => {},
  getStatus = () => null,
}) {
  const mount = document.getElementById('review-mount');
  const root = el('div', 'panel panel-review');
  const state = {
    lint: null,
    deep: null,
    ignored: readIgnored(),
    busy: null,
    expanded: new Set(),
    error: null,
    /** 批量勾选（key = `check|id`）。 */
    picks: new Set(),
    /** 批量进度：{ mode:'verify'|'ignore', index, total } */
    batch: null,
    /** 本次会话刚复核过的页：id → { by, at, trust }。列表/文档的就地反馈靠它（重算回来之前）。 */
    verified: new Map(),
    /** 批量是否包含有页面矛盾的条目（默认不含；勾上时要再确认一次）。 */
    includeConflicts: false,
    /** 上次深度检查的时间（本次会话；缓存里的深度建议用 lint.at 近似）。 */
    deepAt: '',
    /** 后台静默重跑 lint 中（不拦按钮、不清列表，只在时间行上说明一句）。 */
    syncing: false,
    /** 后台静默重查失败的原因（列表保持上一份快照，并在时间行上明说）。 */
    syncError: '',
  };
  if (!mount) return { open() {}, element: root, state };

  // ───────────────────────── 忙碌态 / 提示 ─────────────────────────

  /** 忙碌时被挡掉的操作统一给一句提示 —— 不允许点了完全没动静（静默 return 是这一页的老毛病）。 */
  function busyHint() {
    if (state.busy === 'verify') return '正在标记复核，稍等…';
    if (state.busy === 'batch-verify') return '正在批量复核，稍等…';
    if (state.busy === 'batch-ignore') return '正在批量忽略，稍等…';
    if (state.busy === 'deep') return '正在进行深度检查，稍等…';
    if (state.busy === 'load') return '正在重新检查，稍等…';
    return '正在处理，稍等…';
  }

  /** @returns {boolean} 是 true 表示这次点击被忙碌态挡掉了（已经给过提示）。 */
  function blockedByBusy() {
    if (!state.busy) return false;
    notify(busyHint(), 'info');
    return true;
  }

  /** 当前列表里「有页面矛盾、需要逐条确认」的条目。 */
  function conflictFindings() {
    const findings = Array.isArray(state.lint?.findings) ? state.lint.findings : [];
    return findings.filter(
      (finding) => isConflictFinding(finding) && finding.id && !state.ignored.has(keyOf(finding)),
    );
  }

  /** 「含矛盾」是一次危险开关：打开时再确认一次，取消就保持关闭。 */
  function confirmIncludeConflicts(count, action) {
    if (!count) return true;
    try {
      if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
        return window.confirm(`将连同 ${count} 条有页面矛盾的条目一起${action}，确定继续？`);
      }
    } catch {
      /* confirm 不可用时按取消处理 */
    }
    return false;
  }

  // ───────────────────────── DOM 骨架 ─────────────────────────

  const bar = el('div', 'panel-toolbar');
  const summaryEl = el('span', 'panel-count', '正在检查…');
  summaryEl.dataset.summary = 'true';
  const recheck = el('button', 'btn btn-sm', '重新检查');
  recheck.type = 'button';
  recheck.dataset.act = 'recheck';
  recheck.setAttribute('aria-label', '重新跑一遍健康检查');
  bar.append(summaryEl, recheck);

  const metaLine = el('p', 'lint-meta muted', '');
  // 页面正文统一在右侧「文档内容」面板里看（docViewer），面板里不再就地展开。
  const groupsBox = el('div', 'review-groups');
  const emptyBox = el('p', 'panel-empty', '没有待确认事项。');
  emptyBox.hidden = true;
  const errorBox = el('p', 'panel-error', '');
  errorBox.hidden = true;

  // 批量条：和资料面板的全选条同一套格律 —— 一行
  // 左「全选 / 取消全选」切换按钮 + 「已选 N 条」，右「批量复核 | 批量忽略」两段
  // 首尾相连的分段按钮（`.batch-seg` 样式在 styles-import.css 里全局定义，直接复用）；
  // 复核人输入框紧随其下（372px 的侧栏里硬挤一行会换行错位）。
  // 待确认没有删除语义：清空选择就是再点一下同一个切换按钮，不再单独放「清空」。
  const batchBar = el('div', 'panel-toolbar-row panel-batch review-batch');
  const batchAll = el('button', 'btn btn-sm', '全选');
  batchAll.type = 'button';
  batchAll.dataset.act = 'batch-all';
  batchAll.setAttribute('aria-pressed', 'false');
  batchAll.setAttribute('aria-label', '勾选当前列表里的全部条目');
  const batchCount = el('span', 'panel-count', '已选 0 条');
  batchCount.dataset.batchCount = 'true';
  const batchVerify = el('button', 'btn btn-sm btn-primary', '批量复核');
  batchVerify.type = 'button';
  batchVerify.dataset.act = 'batch-verify';
  batchVerify.setAttribute('aria-label', '把勾选的页面逐个标记为已复核');
  const batchIgnore = el('button', 'btn btn-sm', '批量忽略');
  batchIgnore.type = 'button';
  batchIgnore.dataset.act = 'batch-ignore';
  batchIgnore.setAttribute('aria-label', '把勾选的条目从待办里隐藏（本会话内）');
  // 分段按钮组：只有外层一条边框，两个按钮贴在同一个矩形里（不留 gap）。
  const batchSeg = el('div', 'batch-seg');
  batchSeg.setAttribute('role', 'group');
  batchSeg.setAttribute('aria-label', '批量操作：复核 / 忽略');
  batchSeg.append(batchVerify, batchIgnore);
  batchBar.append(batchAll, batchCount, batchSeg);

  const batchReviewerRow = el('div', 'panel-toolbar-row review-batch-reviewer-row');
  const batchReviewer = el('input', 'settings-input review-batch-reviewer');
  batchReviewer.id = 'review-batch-reviewer';
  batchReviewer.type = 'text';
  batchReviewer.placeholder = '复核人';
  batchReviewer.setAttribute('aria-label', '批量复核时使用的复核人名字');
  batchReviewer.value = readReviewer();
  batchReviewer.addEventListener('input', () => writeReviewer(batchReviewer.value));
  // 「含矛盾」开关：默认关闭（矛盾的条目不参与批量，需逐条确认），打开时再确认一次。
  const includeWrap = el('label', 'review-batch-include');
  includeWrap.hidden = true;
  const includeBox = el('input', null);
  includeBox.type = 'checkbox';
  includeBox.id = 'review-batch-include-conflicts';
  includeBox.dataset.act = 'batch-include-conflicts';
  includeBox.setAttribute('aria-label', '允许批量处理有页面矛盾的条目（默认关闭；打开时会再确认一次）');
  const includeText = el('span', 'review-batch-include-text', '含矛盾（0）');
  includeWrap.append(includeBox, includeText);
  includeBox.addEventListener('change', () => {
    const count = conflictFindings().length;
    if (includeBox.checked && !confirmIncludeConflicts(count, '批量处理')) {
      includeBox.checked = false;
      state.includeConflicts = false;
      notify('已取消：有页面矛盾的条目需要先逐条确认', 'info');
      renderBatchCount();
      return;
    }
    state.includeConflicts = includeBox.checked;
    if (!state.includeConflicts) {
      for (const key of [...state.picks]) {
        if (String(key).startsWith('conflict|')) state.picks.delete(key);
      }
      notify('已排除有页面矛盾的条目', 'info');
    } else {
      notify(`批量操作将包含 ${count} 条有页面矛盾的条目`, 'info');
    }
    render();
  });
  batchReviewerRow.append(batchReviewer, includeWrap);

  // 「可批量 / 有矛盾」两段计数 + 跳过提示（有矛盾时一定说出来，不能悄悄跳过）。
  const batchHint = el('p', 'review-batch-hint muted', '');
  batchHint.dataset.batchHint = 'true';
  batchHint.hidden = true;

  const restoreBar = el('div', 'review-restore');
  restoreBar.hidden = true;
  const restoreBtn = el('button', 'btn btn-sm', '恢复已忽略');
  restoreBtn.type = 'button';
  restoreBtn.dataset.act = 'restore-ignored';
  restoreBtn.setAttribute('aria-label', '把本会话里忽略的条目全部放回队列');
  restoreBar.append(restoreBtn);

  const deepBox = el('section', 'review-deep');
  const deepHead = el('div', 'deep-head');
  deepHead.append(el('h4', null, '深度检查'));
  const deepBtn = el('button', 'btn btn-sm', '深度检查');
  deepBtn.type = 'button';
  deepBtn.dataset.act = 'deep';
  deepBtn.setAttribute('aria-label', '让模型按领域抽样，找跨页矛盾与缺失概念');
  deepHead.append(deepBtn);
  // 成本小字：深度检查要调模型，用户点之前应该知道要花 token。
  const deepCost = el('p', 'deep-cost muted', '抽样约 12 篇 · 只出建议不写盘 · 会花 token');
  const deepAtLine = el('p', 'deep-at muted', '');
  deepAtLine.hidden = true;
  // 一行说明：深度检查只出建议，落库交给 DSH 的 Agent（配合每条建议的「复制修复指令」）。
  const deepNote = el('p', 'deep-note muted', '只出建议；复制指令给 DSH Agent 执行（写入前仍需人工确认）。');
  const deepList = el('ul', 'deep-suggestions');
  deepList.hidden = true;
  deepBox.append(deepHead, deepCost, deepAtLine, deepNote, deepList);

  batchAll.addEventListener('click', () => {
    if (blockedByBusy()) return;
    // 一个按钮两态（资料页同一套）：已全选 → 清空；否则 → 全选。
    // 待确认没有删除语义，清空选择就靠这一下，不再单独放「清空」。
    const list = pickableFindings();
    if (allPicked()) {
      state.picks.clear();
      render();
      return;
    }
    if (!list.length) {
      const conflicts = conflictFindings().length;
      notify(
        conflicts ? `没有可批量勾选的条目：${conflicts} 条有页面矛盾，需逐条确认` : '没有可批量勾选的条目',
        'info',
      );
      return;
    }
    for (const item of list) state.picks.add(item.key);
    render();
  });
  batchVerify.addEventListener('click', () => batchVerifyAll());
  batchIgnore.addEventListener('click', () => batchIgnoreAll());

  root.append(bar, metaLine, batchBar, batchReviewerRow, batchHint, restoreBar, groupsBox, emptyBox, errorBox, deepBox);
  mount.replaceChildren(root);

  // ───────────── 复核人姓名：只问一次（就地小对话框） ─────────────

  // 没有记住复核人名字时才弹；确认 = 直接继续这次复核（不需要再点第二次），取消 = 什么都不做。
  // 挂在 body 上（侧栏 `.side-body` 会滚、会裁切），位置贴着触发它的按钮。
  const dialog = el('div', 'reviewer-dialog');
  dialog.id = 'reviewer-dialog';
  dialog.hidden = true;
  const dialogBackdrop = el('div', 'reviewer-dialog-backdrop');
  dialogBackdrop.dataset.act = 'reviewer-cancel';
  const dialogCard = el('div', 'reviewer-dialog-card');
  dialogCard.setAttribute('role', 'dialog');
  dialogCard.setAttribute('aria-modal', 'true');
  dialogCard.setAttribute('aria-labelledby', 'reviewer-dialog-title');
  const dialogTitle = el('h4', 'reviewer-dialog-title', '复核人姓名');
  dialogTitle.id = 'reviewer-dialog-title';
  const dialogHint = el('p', 'reviewer-dialog-hint muted', '只记在本地；确认后直接完成这次复核，之后不再问。');
  const dialogInput = el('input', 'settings-input reviewer-dialog-input');
  dialogInput.id = 'reviewer-dialog-input';
  dialogInput.type = 'text';
  dialogInput.maxLength = 40;
  dialogInput.placeholder = '例如 张三';
  dialogInput.autocomplete = 'off';
  dialogInput.setAttribute('aria-label', '复核人姓名（必填）');
  const dialogError = el('p', 'reviewer-dialog-error');
  dialogError.hidden = true;
  const dialogActions = el('div', 'reviewer-dialog-actions');
  const dialogCancel = el('button', 'btn btn-sm', '取消');
  dialogCancel.type = 'button';
  dialogCancel.dataset.act = 'reviewer-cancel';
  const dialogConfirm = el('button', 'btn btn-sm btn-primary', '确认并复核');
  dialogConfirm.type = 'button';
  dialogConfirm.dataset.act = 'reviewer-confirm';
  dialogActions.append(dialogCancel, dialogConfirm);
  dialogCard.append(dialogTitle, dialogHint, dialogInput, dialogError, dialogActions);
  dialog.append(dialogBackdrop, dialogCard);
  document.body.append(dialog);

  /** 待回答的对话框 resolve（同一时间只允许一个）。 */
  let dialogResolve = null;

  function closeReviewerDialog(name = '') {
    const resolve = dialogResolve;
    dialogResolve = null;
    dialog.hidden = true;
    dialogInput.classList.remove('is-invalid');
    dialogError.hidden = true;
    dialogError.textContent = '';
    document.removeEventListener('keydown', onDialogKeydown, true);
    if (resolve) resolve(String(name || '').trim());
  }

  /** 必填校验失败：就地红框 + 红字，对话框不关（绝不只弹一条底部 toast）。 */
  function rejectReviewerDialog() {
    dialogInput.classList.add('is-invalid');
    dialogError.textContent = '先填一下复核人名字（只记在本地）';
    dialogError.hidden = false;
    dialogInput.focus();
  }

  function confirmReviewerDialog() {
    const name = String(dialogInput.value || '').trim();
    if (name === '') {
      rejectReviewerDialog();
      return;
    }
    writeReviewer(name);
    syncReviewerInputs();
    closeReviewerDialog(name);
  }

  function onDialogKeydown(event) {
    if (dialog.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeReviewerDialog('');
      return;
    }
    if (event.key === 'Enter' && event.target === dialogInput) {
      event.preventDefault();
      confirmReviewerDialog();
    }
  }

  /** 把对话框摆到触发按钮下方（放不下就上方），不遮住按钮；按钮在滚动容器里露不全时先让它可见。 */
  function positionReviewerDialog(anchor) {
    dialogCard.style.left = '';
    dialogCard.style.top = '';
    if (!anchor || typeof anchor.getBoundingClientRect !== 'function') return; // 没有锚点就落在 CSS 默认位置
    try {
      anchor.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } catch {
      /* 老浏览器不认参数：忽略 */
    }
    const rect = anchor.getBoundingClientRect();
    if (!Number.isFinite(rect.top)) return;
    const gap = 8;
    const width = dialogCard.offsetWidth || 296;
    const height = dialogCard.offsetHeight || 176;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const left = Math.min(Math.max(rect.left, gap), Math.max(gap, vw - width - gap));
    let top = rect.bottom + gap;
    if (top + height > vh - gap) top = rect.top - height - gap; // 下面放不下 → 放上方
    top = Math.min(Math.max(top, gap), Math.max(gap, vh - height - gap)); // 再兜底钳进视口
    dialogCard.style.left = `${Math.round(left)}px`;
    dialogCard.style.top = `${Math.round(top)}px`;
  }

  /**
   * 问一次复核人姓名。已有名字时调用方不会走到这里（不会重复问）。
   * @param {{ anchor?: HTMLElement|null }} [options] anchor：贴着哪个按钮出现
   * @returns {Promise<string>} 名字；空串 = 用户取消（不做事）
   */
  function askReviewerName({ anchor = null } = {}) {
    if (dialogResolve) return Promise.resolve('');
    return new Promise((resolve) => {
      dialogResolve = resolve;
      dialogInput.value = readReviewer();
      dialogInput.classList.remove('is-invalid');
      dialogError.hidden = true;
      dialogError.textContent = '';
      dialog.hidden = false;
      positionReviewerDialog(anchor);
      document.addEventListener('keydown', onDialogKeydown, true);
      requestAnimationFrame(() => {
        dialogInput.focus();
        dialogInput.select();
      });
    });
  }

  dialogBackdrop.addEventListener('click', () => closeReviewerDialog(''));
  dialogCancel.addEventListener('click', () => closeReviewerDialog(''));
  dialogConfirm.addEventListener('click', () => confirmReviewerDialog());
  dialogInput.addEventListener('input', () => {
    if (String(dialogInput.value || '').trim() !== '') {
      dialogInput.classList.remove('is-invalid');
      dialogError.hidden = true;
    }
  });

  /** 名字改了就同步到所有姓名输入框（批量条 / 文档动作行）。 */
  function syncReviewerInputs() {
    const name = readReviewer();
    if (batchReviewer.value !== name) batchReviewer.value = name;
    const host = docViewer?.element;
    const reviewer = host?.querySelector('#review-preview-reviewer');
    if (reviewer && reviewer.value !== name) reviewer.value = name;
  }

  // ───────────── 就地错误提示（失败不再只靠底部 toast） ─────────────

  /** 行内红字（按钮旁）。 */
  function setRowError(id, message) {
    for (const row of root.querySelectorAll('.finding-item')) {
      if (row.dataset.id !== id) continue;
      const host = row.querySelector('.finding-summary') || row;
      let box = host.querySelector('.finding-error');
      if (!box) {
        box = el('p', 'finding-error');
        host.append(box);
      }
      box.hidden = !message;
      box.textContent = message || '';
      row.classList.toggle('has-error', Boolean(message));
    }
  }

  function clearRowError(id) {
    setRowError(id, '');
  }

  /** 文档动作行下面的红字（打开着的那一页才写）。 */
  function setDocError(message) {
    const host = docViewer?.element;
    if (!host) return;
    // buildDocHtml 返回的是 `.doc-page` 的 innerHTML（外层 div 不会出现在面板里），
    // 所以往渲染出来的正文容器里挂。
    const wrap = host.querySelector('.docview-markdown') || host.querySelector('.docview-body');
    if (!wrap) return;
    let box = wrap.querySelector('.preview-error');
    if (!box) {
      box = el('p', 'preview-error');
      wrap.append(box);
    }
    box.hidden = !message;
    box.textContent = message || '';
  }

  function clearDocError() {
    setDocError('');
  }

  // ───────────── 复核（一次点击完成；缺名字才弹框） ─────────────

  /**
   * 复核一页：名字只在第一次问（存 localStorage）；之后点一次就走完。
   * 成功 → 就地更新这一行 + 文档动作行，然后后台静默重查（列表/计数随之收敛）；
   * 失败 / 缺名字 → 就地提示（行内 / 输入框旁红字），toast 只作第二重。
   * @param {string} id 页面 id
   * @param {{ anchor?: HTMLElement|null }} [options]
   * @returns {Promise<boolean>} 是否真的复核成功
   */
  async function verifyPage(id, { anchor = null } = {}) {
    if (!id) return false;
    if (blockedByBusy()) return false;
    clearRowError(id);
    clearDocError();
    let name = (readReviewer() || '').trim();
    if (name === '') {
      // 第一次：就地小对话框；确认后直接继续这次复核。
      name = await askReviewerName({ anchor });
      if (name === '') return false; // 取消 = 不做事
      // 等名字的这段时间里可能已经有别的操作在跑：别并发写两次。
      if (blockedByBusy()) return false;
    }
    setBusy('verify');
    let ok = false;
    try {
      const result = await api.verify(id, name);
      const trust = verifyTrust(result);
      state.verified.set(id, {
        by: name,
        at: result?.verified?.at || new Date().toISOString(),
        trust,
      });
      state.ignored.delete(`unverified|${id}`);
      writeIgnored(state.ignored);
      ok = true;
      // B：先就地改这一行与文档动作区，用户立刻看到变化（不用等重查）。
      patchVerifiedUi(id);
      if (trust.tier === 'human-reviewed') notify('已标记复核：' + id, 'ok');
      else notify(`已记录复核：${id}（这页仍显示「${trust.label || '矛盾'}」，需另行处理）`, 'info');
    } catch (error) {
      const message = error?.message || '标记复核失败';
      setRowError(id, message);
      setDocError(message);
      notify(message, 'bad');
    } finally {
      setBusy(null);
    }
    if (!ok) return false;
    // C：正文顶部状态 / 动作行重新取一次，保证与列表一致。
    await refreshDoc(id);
    // A：全量重查放后台（不清空列表、不抢滚动、不拦按钮），计数随之收敛。
    silentRecheck();
    return true;
  }

  // ───────────────────────── 渲染 ─────────────────────────

  /** 勾选框的可用性：忙碌态全禁；有矛盾的条目要开了「含矛盾」才能勾。 */
  function syncSelects() {
    for (const box of root.querySelectorAll('.finding-select')) {
      const lockedByConflict = !state.includeConflicts && /^conflict\|/.test(box.dataset.key || '');
      box.disabled = Boolean(state.busy) || lockedByConflict;
      box.closest('.finding-item')?.classList.toggle('is-locked', lockedByConflict && !state.busy);
    }
  }

  /** 把当前忙碌态刷到（可能刚重建的）DOM 上；**不改** state.busy。 */
  function applyBusyUi() {
    const busy = Boolean(state.busy);
    root.setAttribute('aria-busy', String(busy));
    // 只接管「因为忙碌而禁用」的按钮，别把本来就 disabled 的（已复核）重新打开。
    for (const button of root.querySelectorAll('button')) {
      if (busy) {
        if (!button.disabled) {
          button.disabled = true;
          button.dataset.busyDisabled = '1';
        }
      } else if (button.dataset.busyDisabled === '1') {
        button.disabled = false;
        delete button.dataset.busyDisabled;
      }
    }
    syncSelects();
    renderBatchCount();
  }

  function setBusy(next) {
    state.busy = next;
    if (next) {
      summaryEl.textContent =
        next === 'deep'
          ? '正在进行深度检查…'
          : next === 'verify'
            ? '正在标记复核…'
            : next === 'batch-verify'
              ? '正在批量复核…'
              : next === 'batch-ignore'
                ? '正在批量忽略…'
                : '正在检查…';
    }
    applyBusyUi();
  }

  function lampClass(level) {
    return level === 'error' ? 'lamp-red' : level === 'todo' ? 'lamp-yellow' : '';
  }

  function findingTitle(finding) {
    if (!finding.id) return '知识库级问题';
    return getTitle(finding.id) || finding.id;
  }

  function normalizedConflicts(page) {
    const list = Array.isArray(page?.conflicts) ? page.conflicts : [];
    return list.map((conflict) => {
      const otherId = String(conflict.with || '')
        .replace(/^\/+/, '')
        .replace(/\.md$/, '');
      return {
        topic: conflict.topic || '页面间存在矛盾',
        a: { id: page.id, title: page.title || getTitle(page.id), quote: conflict.claim || '' },
        b: { id: otherId, title: getTitle(otherId) || otherId, quote: conflict.theirs || '' },
      };
    });
  }

  async function toggleConflict(row, finding) {
    const box = row.querySelector('.finding-conflict');
    if (!box) return;
    const key = keyOf(finding);
    if (!box.hidden) {
      box.hidden = true;
      box.replaceChildren();
      state.expanded.delete(key);
      return;
    }
    box.hidden = false;
    box.replaceChildren(el('p', 'muted', '正在读取这一页的矛盾记录…'));
    state.expanded.add(key);
    try {
      const payload = await api.page(finding.id);
      const page = payload?.page || payload;
      const conflicts = normalizedConflicts(page);
      if (!conflicts.length) {
        box.replaceChildren(el('p', 'muted', '这一页没有记录矛盾详情。'));
        return;
      }
      box.replaceChildren(
        renderConflictComparison(conflicts, {
          onOpenPage: (id) => {
            selectPage(id, { source: 'review-conflict', openDetail: true, focus: true });
            closeNav();
          },
          onViewGraph: (ids) => {
            highlight(ids, { fit: true });
            notify('已在星图上点亮矛盾两侧的页面', 'info');
          },
          onReview: (id) => openForReview(id),
        }),
      );
    } catch (error) {
      box.replaceChildren(el('p', 'panel-error', error?.message || '读取矛盾详情失败'));
    }
  }

  /** 矛盾卡里的「去复核」：打开这一页的正文并把焦点放到「标记已复核」。 */
  function openForReview(id) {
    if (!id) return;
    toggleDoc(id, { focusVerify: true });
  }

  // ───────────────── 文档内容（右侧 docViewer） ─────────────────

  /** 行上的「正在查看」样式（同一时间只开一份；清单可滚动，样式只是辅助）。 */
  function syncDocRows() {
    const openId = docViewer && docViewer.isOpen() ? docViewer.current()?.id || null : null;
    for (const row of root.querySelectorAll('.finding-item')) {
      row.classList.toggle('is-viewing', Boolean(openId) && row.dataset.id === openId);
    }
  }

  function focusVerifyButton() {
    const host = docViewer?.element;
    if (!host) return;
    requestAnimationFrame(() => host.querySelector('[data-act="verify-here"]')?.focus({ preventScroll: true }));
  }

  /** 正文 + 信任灯 + 就地复核动作，拼成 docViewer 要的 HTML 字符串。 */
  function buildDocHtml(page, id, titleText) {
    const wrap = el('div', 'doc-page');
    const trust = page?.trust;
    if (trust?.lamp || trust?.label) {
      const line = el('p', 'preview-trust');
      if (trust?.lamp) line.append(el('span', `lamp lamp-${trust.lamp}`));
      line.append(el('span', 'muted', trust.label || trust.tier || ''));
      wrap.append(line);
    }
    wrap.append(el('p', 'preview-id muted', page?.id || id));

    const body = el('div', 'preview-body');
    const source = String(page?.body || '');
    if (source.trim() === '') body.append(el('p', 'muted', '（这一页没有正文）'));
    else body.append(renderMarkdown(source, { pagePath: page?.path, footnotes: page?.footnotes }).fragment);
    wrap.append(body);

    // 复核动作放在正文下方（html 字符串带不了事件，插进面板后再 wire）。
    // 已经复核过的页：动作行直接是「已复核」（禁用），不再给复核人输入框。
    const actions = el('div', 'preview-actions');
    const openBtn = el('button', 'btn btn-sm', '在详情里打开');
    openBtn.type = 'button';
    openBtn.dataset.act = 'open-detail';
    const verified = verifiedEntryFor(page, id);
    if (verified) {
      const note = el('span', 'preview-verified muted', verifiedText(verified));
      const done = el('button', 'btn btn-sm is-verified', verifiedLabel(verified));
      done.type = 'button';
      done.dataset.act = 'verify-here';
      done.disabled = true;
      done.setAttribute('aria-label', `${titleText} ${verifiedLabel(verified)}`);
      actions.append(note, done, openBtn);
    } else {
      const reviewer = el('input', 'settings-input preview-reviewer');
      reviewer.id = 'review-preview-reviewer';
      reviewer.type = 'text';
      reviewer.placeholder = '复核人（例如 张三）';
      reviewer.setAttribute('aria-label', '复核人名字');
      const verifyBtn = el('button', 'btn btn-sm btn-primary', '标记已复核');
      verifyBtn.type = 'button';
      verifyBtn.dataset.act = 'verify-here';
      verifyBtn.title = '直接标记已复核（复核人只问一次）';
      verifyBtn.setAttribute('aria-label', `把 ${titleText} 标记为已复核`);
      actions.append(reviewer, verifyBtn, openBtn);
    }
    wrap.append(actions);
    return wrap.innerHTML;
  }

  /** 这一页是不是已经复核过：本次会话刚复核的记录优先，其次看服务端 trust。 */
  function verifiedEntryFor(page, id) {
    const local = state.verified.get(id);
    if (local) return local;
    if (page?.trust?.tier === 'human-reviewed') return { by: '', at: '', trust: page.trust };
    return null;
  }

  /**
   * 复核结果按钮的文案：信任真正转成 human-reviewed 才叫「已复核」；
   * 已过期这类页面复核记录写进去了、但灯还是黄的，只算「已记录复核」（不假装变绿）。
   */
  function verifiedLabel(entry) {
    return entry?.trust?.tier === 'human-reviewed' ? '已复核' : '已记录复核';
  }

  /** `已复核 · 张三 · 2026-12-11 23:20`（有哪段显示哪段）。 */
  function verifiedText(entry) {
    const parts = [verifiedLabel(entry)];
    if (entry?.by) parts.push(entry.by);
    if (entry?.at) parts.push(formatAt(entry.at));
    return parts.join(' · ');
  }

  /** api.verify 的返回里带 trust（真实栈与 demo 都有）；没有就按「刚复核」乐观处理。 */
  function verifyTrust(result) {
    const trust = result?.trust;
    if (trust && typeof trust === 'object') return trust;
    return { tier: 'human-reviewed', lamp: 'green', label: '已复核', reason: '刚刚复核' };
  }

  /** 复核成功后的就地反馈（不等整表重查）：行按钮 / 徽标 + 文档动作行。 */
  function patchVerifiedUi(id) {
    const entry = state.verified.get(id);
    if (!entry) return;
    const title = getTitle(id) || id;
    for (const row of root.querySelectorAll('.finding-item')) {
      if (row.dataset.id !== id) continue;
      row.classList.add('is-reviewed');
      const button = row.querySelector('.finding-actions [data-act="review"]');
      if (button) {
        button.textContent = verifiedLabel(entry);
        button.disabled = true;
        // 别让 applyBusyUi 把「因为忙碌才禁用」的标记当成可恢复，否则按钮又被放开。
        delete button.dataset.busyDisabled;
        button.classList.remove('btn-primary');
        button.classList.add('is-verified');
        button.setAttribute('aria-label', `${title} ${verifiedLabel(entry)}`);
      }
      const badge = row.querySelector('.finding-check');
      if (badge && (row.dataset.check === 'unverified' || row.dataset.check === 'hash-mismatch')) {
        badge.textContent = '已复核';
        badge.classList.add('is-green');
      }
    }
    patchDocVerifiedUi(id);
  }

  /** 文档面板的动作行 / 信任灯同步成已复核态（正文本身由 refreshDoc 重取）。 */
  function patchDocVerifiedUi(id) {
    const host = docViewer?.element;
    if (!host || !docViewer?.isOpen() || docViewer.current()?.id !== id) return;
    const entry = state.verified.get(id);
    if (!entry) return;
    const trust = entry.trust;
    const trustLine = host.querySelector('.preview-trust');
    if (trustLine && (trust?.lamp || trust?.label)) {
      trustLine.replaceChildren(
        el('span', `lamp lamp-${trust.lamp || 'green'}`),
        el('span', 'muted', trust.label || '已复核'),
      );
    }
    const verifyBtn = host.querySelector('[data-act="verify-here"]');
    if (verifyBtn) {
      verifyBtn.textContent = verifiedLabel(entry);
      verifyBtn.disabled = true;
      verifyBtn.classList.remove('btn-primary');
      verifyBtn.classList.add('is-verified');
    }
    const reviewer = host.querySelector('#review-preview-reviewer');
    if (reviewer) reviewer.disabled = true;
  }

  /**
   * 复核后重取这一页：正文顶部的信任灯与动作行也要跟列表一致。
   * @param {string} id
   * @param {{ syncTrust?: boolean }} [options] syncTrust：把 `/page` 的实时 trust 与列表快照比对校正
   */
  async function refreshDoc(id, { syncTrust = true } = {}) {
    if (!docViewer?.isOpen() || docViewer.current()?.id !== id) return;
    try {
      const payload = await api.page(id);
      const page = payload?.page ?? payload;
      if (!page || !docViewer?.isOpen() || docViewer.current()?.id !== id) return;
      const titleText = page.title || getTitle(id) || id;
      docViewer.update({ id, title: titleText, meta: id, html: buildDocHtml(page, id, titleText) });
      wireDocActions(id);
      if (syncTrust) syncRowTrust(id, page.trust);
    } catch (error) {
      notify('文档内容没刷新成功：' + (error?.message || '未知错误'), 'info');
    }
  }

  /** innerHTML 插进去之后再把事件接回来（每次 update 都会重绘，所以只接一次）。 */
  function wireDocActions(id) {
    const host = docViewer?.element;
    if (!host) return;
    const reviewer = host.querySelector('#review-preview-reviewer');
    if (reviewer) {
      reviewer.value = readReviewer();
      reviewer.addEventListener('input', () => writeReviewer(reviewer.value));
    }
    host.querySelector('[data-act="verify-here"]')?.addEventListener('click', (event) =>
      // 缺名字时就地弹框，确认后直接继续这次复核（事件对象里拿锚点，别在异步后取）。
      verifyPage(id, { anchor: event?.currentTarget || host.querySelector('[data-act="verify-here"]') }),
    );
    host.querySelector('[data-act="open-detail"]')?.addEventListener('click', () => {
      docViewer.close();
      closeNav();
      selectPage(id, { source: 'review-preview', openDetail: true, focus: false });
    });
  }

  /**
   * 在右侧文档面板里打开 / 切换一页。
   * 再点同一条 = 关闭；点另一条 = 直接换；`focusVerify` 用于矛盾卡里的「去复核」。
   * 拿到 `/page` 的实时 trust 后校正列表里这一行的徽标（文档与列表不能各说各话）。
   * @param {string} id 页面 id
   * @param {{ focusVerify?: boolean }} [options]
   */
  async function toggleDoc(id, { focusVerify = false } = {}) {
    if (!id || !docViewer) return;
    const titleText = getTitle(id) || id;
    const alreadyOpen = docViewer.isOpen() && docViewer.current()?.id === id;
    if (alreadyOpen) {
      if (!focusVerify) {
        docViewer.toggle({ id });
        syncDocRows();
        return;
      }
      // 已经在看这一页：只把焦点移到「标记已复核」，不重新取数。
      focusVerifyButton();
      return;
    }
    docViewer.toggle({ id, title: titleText, meta: id, loading: true });
    syncDocRows();
    try {
      // `/page` 的响应是 `{ ok, page }`：正文在 `page` 里。
      const payload = await api.page(id);
      const page = payload?.page ?? payload;
      const html = buildDocHtml(page, id, titleText);
      docViewer.update({ id, title: page?.title || titleText, meta: id, html });
      wireDocActions(id);
      // 列表来自 lint 快照，可能落后于 `/page` 的实时状态：不一致就就地校正。
      syncRowTrust(id, page?.trust);
      if (focusVerify) focusVerifyButton();
    } catch (error) {
      docViewer.update({ id, title: titleText, meta: id, error: '读取失败：' + (error?.message || '未知错误') });
      notify(error?.message || '读取页面失败', 'bad');
    }
  }

  /**
   * `/page` 的实时 trust 与列表快照对不上时，就地更新这一行的徽标 / 按钮：
   * 文档说「已复核」、列表还写「未复核」是最容易让人怀疑产品的状态，必须当场纠正。
   * @param {string} id
   * @param {{ tier?: string, lamp?: string, label?: string }|null|undefined} trust
   * @returns {boolean} 是否真的校正了
   */
  function syncRowTrust(id, trust) {
    if (!id || !trust || typeof trust !== 'object') return false;
    // 只有「确实通过人工复核」才算：有矛盾的页面 tier 也是 human-reviewed，但灯是红的，
    // 这种页面不能把列表徽标改成「已复核」。
    const reviewed = trust.tier === 'human-reviewed' && trust.lamp !== 'red';
    if (!reviewed) return false;
    const entry = state.verified.get(id);
    if (entry && entry.trust?.tier === 'human-reviewed' && entry.trust?.lamp !== 'red') return false;
    state.verified.set(id, {
      by: entry?.by || '',
      at: entry?.at || '',
      trust,
      from: 'page',
    });
    patchVerifiedUi(id);
    // 列表快照已经不准了：后台静默重查一次（不清空、不抢滚动）。
    scheduleSilentRecheck();
    return true;
  }

  /**
   * 当前可批量勾选的条目（有 id、没被忽略）。
   * 有页面矛盾的条目默认不纳入（需逐条确认），开了「含矛盾」才可选。
   */
  function pickableFindings({ includeConflicts = state.includeConflicts } = {}) {
    const findings = Array.isArray(state.lint?.findings) ? state.lint.findings : [];
    const list = [];
    for (const finding of findings) {
      if (!finding.id) continue;
      if (resolvedByLocalVerify(finding)) continue;
      const key = keyOf(finding);
      if (state.ignored.has(key)) continue;
      if (isConflictFinding(finding) && !includeConflicts) continue;
      list.push({ key, finding });
    }
    return list;
  }

  /**
   * 当前是否「已全选」：可批量勾选的条目全在 picks 里（一条都没有可选时，
   * 只要还留着勾选也算「已全选」，好让切换按钮始终能把选择清掉）。
   */
  function allPicked() {
    const list = pickableFindings();
    if (!list.length) return state.picks.size > 0;
    return list.every((item) => state.picks.has(item.key));
  }

  /** 批量条计数与可用性（格律同资料面板：已选 N 条 + 动作按钮；勾选后按钮显强调色）。 */
  function renderBatchCount() {
    const count = state.picks.size;
    batchCount.textContent = `已选 ${count} 条`;
    const idle = !state.busy;
    const ready = idle && count > 0;
    const conflicts = conflictFindings();
    // 左边是一个切换按钮：文案与 aria-pressed 都表示「现在是不是全选」。
    const all = allPicked();
    batchAll.textContent = all ? '取消全选' : '全选';
    batchAll.setAttribute('aria-pressed', String(all));
    batchAll.setAttribute('aria-label', all ? '取消全部勾选' : '勾选当前列表里的全部条目');
    // 没得选、也没选过才禁用（留着残留勾选时这一下要能把选择清掉）。
    batchAll.disabled = !idle || (pickableFindings().length === 0 && count === 0);
    batchVerify.disabled = !ready;
    batchIgnore.disabled = !ready;
    batchVerify.classList.toggle('is-emph', ready);
    batchIgnore.classList.toggle('is-emph', ready);
    batchReviewer.disabled = !idle;
    includeWrap.hidden = conflicts.length === 0;
    includeBox.disabled = !idle || conflicts.length === 0;
    includeBox.checked = state.includeConflicts;
    includeText.textContent = `含矛盾（${conflicts.length}）`;
    includeWrap.classList.toggle('is-on', state.includeConflicts);
    renderBatchHint(count, conflicts);
  }

  /** 「可批量 / 有矛盾」两段计数 + 跳过提示（有矛盾时必须明说，不能悄悄跳过）。 */
  function renderBatchHint(count, conflicts) {
    const total = conflicts.length;
    if (!total) {
      batchHint.hidden = count === 0;
      batchHint.classList.remove('is-warn');
      batchHint.textContent = count === 0 ? '' : `已选 ${count} 条，可以批量复核或批量忽略。`;
      return;
    }
    batchHint.hidden = false;
    batchHint.classList.toggle('is-warn', state.includeConflicts);
    if (state.includeConflicts) {
      batchHint.textContent = `已含矛盾：${total} 条有页面矛盾的条目会一并处理，执行前会再确认一次。`;
    } else if (count > 0) {
      batchHint.textContent = `已选 ${count} 条 · 另有 ${total} 条有页面矛盾未选（需逐条确认）。`;
    } else {
      batchHint.textContent = `另有 ${total} 条有页面矛盾，默认跳过、需逐条确认。`;
    }
  }

  /**
   * 顺序批量复核：同一页只提交一次；失败不中断，最后汇总。
   * 默认跳过有页面矛盾的条目（勾了「含矛盾」才处理，勾选时已确认过一次）。
   */
  async function batchVerifyAll() {
    if (blockedByBusy()) return;
    // 和单条复核同一条路径：名字只在第一次问（就地小对话框），确认后直接继续批量。
    // 以批量条上看得见的输入框为准（它和 localStorage 同步），都没有才弹框。
    let name = (batchReviewer.value || readReviewer() || '').trim();
    if (name === '') {
      name = await askReviewerName({ anchor: batchVerify });
      if (name === '') return; // 取消 = 不做事
    }
    const picked = [...state.picks]
      .map((key) => {
        const [check, id] = String(key).split('|');
        return { key, check, id };
      })
      .filter((item) => item.id);
    const pickedConflicts = picked.filter((item) => item.check === 'conflict');
    const pickedReviewable = picked.filter((item) => isReviewableFinding({ check: item.check, id: item.id }));
    const conflictIds = state.includeConflicts
      ? [...new Set(pickedConflicts.map((item) => item.id))]
      : [];
    const targets = [...new Set([...pickedReviewable.map((item) => item.id), ...conflictIds])];
    // 没被勾选（也不在「含矛盾」里）的冲突条目：明确说「跳过」，不静默。
    const skipped = state.includeConflicts ? 0 : conflictFindings().length;
    if (!targets.length) {
      notify(
        skipped
          ? `勾选的条目里没有可复核的页面；另有 ${skipped} 条页面矛盾需逐条确认`
          : '勾选的条目里没有可复核的页面（只有未复核 / 已过期 / 正文被改 / 页面矛盾可以复核）',
        'info',
      );
      return;
    }
    setBusy('batch-verify');
    let done = 0;
    const failed = [];
    try {
      for (const id of targets) {
        state.batch = { mode: 'verify', index: done, total: targets.length };
        summaryEl.textContent = `正在批量复核 ${done + 1}/${targets.length}…`;
        try {
          const result = await api.verify(id, name);
          state.verified.set(id, {
            by: name,
            at: result?.verified?.at || new Date().toISOString(),
            trust: verifyTrust(result),
          });
          state.ignored.delete(`unverified|${id}`);
          done += 1;
        } catch (error) {
          failed.push({ id, message: error?.message || '失败' });
        }
      }
      writeIgnored(state.ignored);
      state.picks.clear();
    } finally {
      state.batch = null;
      setBusy(null);
      renderBatchCount();
    }
    const parts = [failed.length ? `批量复核：${done} 页成功，${failed.length} 页失败` : `批量复核完成：${done} 页`];
    if (skipped) parts.push(`跳过 ${skipped} 条有页面矛盾的（需逐条确认）`);
    notify(parts.join('；'), failed.length ? 'bad' : 'ok');
    if (failed.length) notify(failed.map((item) => `${item.id}：${item.message}`).join('；'), 'bad');
    // 每一页的结果就地反馈，然后后台静默重查（不清空列表、不抢滚动、不拦按钮）。
    for (const id of targets) patchVerifiedUi(id);
    for (const item of failed) setRowError(item.id, item.message);
    // 打开着的文档如果正好被复核了，正文状态一起刷新。
    const openId = docViewer?.isOpen() ? docViewer.current()?.id : null;
    if (openId && state.verified.has(openId)) await refreshDoc(openId);
    silentRecheck();
  }

  /**
   * 批量忽略：默认跳过有页面矛盾的条目；只在本会话内隐藏（与单条「忽略」一致）。
   */
  function batchIgnoreAll() {
    if (blockedByBusy()) return;
    const picked = [...state.picks];
    if (!picked.length) {
      notify('先勾选要忽略的条目', 'info');
      return;
    }
    const conflictKeys = picked.filter((key) => String(key).startsWith('conflict|'));
    // 「跳过 M 条」按列表里所有需要逐条确认的矛盾条目算（不只看勾选里有没有）。
    const skipped = state.includeConflicts ? 0 : conflictFindings().length;
    const targets = state.includeConflicts ? picked : picked.filter((key) => !conflictKeys.includes(key));
    if (!targets.length) {
      notify(
        `勾选的 ${conflictKeys.length} 条都有页面矛盾：需逐条确认（可勾「含矛盾」一并忽略）`,
        'info',
      );
      return;
    }
    for (const key of targets) state.ignored.add(key);
    writeIgnored(state.ignored);
    state.picks.clear();
    notify(
      skipped
        ? `已忽略 ${targets.length} 条；跳过 ${skipped} 条有页面矛盾的（需逐条确认）`
        : `已忽略 ${targets.length} 条（本会话内，可「恢复已忽略」）`,
      'ok',
    );
    render();
  }

  function findingRow(finding) {
    const level = finding.level || 'hint';
    const row = el('li', `finding-item is-${level}`);
    row.dataset.check = finding.check || '';
    row.dataset.id = finding.id || '';
    row.dataset.level = level;
    row.dataset.key = keyOf(finding);

    // 摘要区（标题行 / 说明 / 行内按钮）：右侧徽标相对它垂直居中，
    // 展开的矛盾卡在它下面，不参与居中。
    const summary = el('div', 'finding-summary');

    const head = el('div', 'finding-head');
    if (finding.id) {
      const check = el('input', 'finding-select');
      check.type = 'checkbox';
      check.dataset.key = row.dataset.key;
      check.checked = state.picks.has(row.dataset.key);
      // 有页面矛盾的条目：默认不能勾（先开了「含矛盾」再说），并说明原因。
      const lockedByConflict = isConflictFinding(finding) && !state.includeConflicts;
      check.disabled = Boolean(state.busy) || lockedByConflict;
      if (lockedByConflict) {
        row.classList.add('is-locked');
        check.setAttribute(
          'aria-label',
          `${findingTitle(finding)} 有页面矛盾，需逐条确认（勾「含矛盾」后可批量处理）`,
        );
      } else {
        check.setAttribute('aria-label', `勾选这条待确认（${findingTitle(finding)}）以便批量处理`);
      }
      check.addEventListener('change', () => {
        if (check.checked) state.picks.add(row.dataset.key);
        else state.picks.delete(row.dataset.key);
        renderBatchCount();
      });
      head.append(check);
    }
    const lamp = el('span', 'lamp ' + lampClass(level));
    head.append(lamp);
    const title = el('button', 'finding-title', findingTitle(finding));
    title.type = 'button';
    title.dataset.act = 'jump';
    title.setAttribute('aria-label', `查看 ${findingTitle(finding)} 的内容`);
    if (!finding.id) title.disabled = true;
    head.append(title);
    // 右侧徽标：保留（「未复核」等信息），在条目里垂直居中。
    summary.append(head);
    const reviewEntry = finding.id ? state.verified.get(finding.id) : null;
    const badge = el('span', 'finding-check', CHECK_LABELS[finding.check] || finding.check || '检查');
    if (reviewEntry && (finding.check === 'unverified' || finding.check === 'hash-mismatch')) {
      // 刚复核过的页：徽标立刻变绿（列表中重算回来之前也已经是这个状态）。
      badge.textContent = '已复核';
      badge.classList.add('is-green');
      row.classList.add('is-reviewed');
    }
    summary.append(badge);

    // 「页面尚未人工复核」这类提示和右侧的「未复核」徽标重复，不再显示；
    // 其它检查（哈希不符 / 过期 / 死链…）的说明照常保留。
    const message = String(finding.message || '');
    const redundant = finding.check === 'unverified' && /^(页面)?尚未人工复核$/.test(message.trim());
    if (message && !redundant) summary.append(el('p', 'finding-message', message));
    if (finding.detail) summary.append(el('p', 'finding-detail muted', finding.detail));

    const actions = el('div', 'finding-actions');
    const canReview = isReviewableFinding(finding) || (isConflictFinding(finding) && Boolean(finding.id));
    if (canReview) {
      if (reviewEntry) {
        // 已复核：按钮就地变「已复核」并禁用（会话内一直保持，刷新后也一样）。
        const done = el('button', 'btn btn-sm is-verified', verifiedLabel(reviewEntry));
        done.type = 'button';
        done.dataset.act = 'review';
        done.disabled = true;
        done.setAttribute('aria-label', `${findingTitle(finding)} ${verifiedLabel(reviewEntry)}`);
        actions.append(done);
      } else {
        // 行内「复核」= 直接复核这一页（不再只是打开文档 + 聚焦按钮，老语义让人以为没反应）。
        // 想看正文点整行 / 标题；第一次复核会就地弹一次姓名框，确认后直接完成。
        const review = el('button', 'btn btn-sm btn-primary', '复核');
        review.type = 'button';
        review.dataset.act = 'review';
        review.title = '直接标记已复核（复核人只问一次）';
        review.setAttribute('aria-label', `直接把 ${findingTitle(finding)} 标记为已复核`);
        review.addEventListener('click', (event) => {
          event.stopPropagation();
          verifyPage(finding.id, { anchor: review });
        });
        actions.append(review);
      }
    }
    if (finding.check === 'conflict' && finding.id) {
      const show = el('button', 'btn btn-sm', '查看矛盾');
      show.type = 'button';
      show.dataset.act = 'show-conflict';
      show.setAttribute('aria-label', '展开矛盾两侧的主张');
      show.addEventListener('click', () => toggleConflict(row, finding));
      actions.append(show);
    }
    const ignore = el('button', 'btn btn-sm', '忽略');
    ignore.type = 'button';
    ignore.dataset.act = 'ignore';
    ignore.setAttribute('aria-label', '本会话内隐藏这一条');
    ignore.addEventListener('click', () => {
      state.ignored.add(keyOf(finding));
      writeIgnored(state.ignored);
      notify('已忽略这一条（刷新后仍隐藏，可一键恢复）', 'info');
      render();
    });
    actions.append(ignore);
    summary.append(actions);
    row.append(summary);

    if (finding.check === 'conflict' && finding.id) {
      const box = el('div', 'finding-conflict');
      box.hidden = true;
      row.append(box);
    }

    // 点整行（标题行 / 条目区域）= 查看内容；行内按钮、勾选框、矛盾展开区不触发。
    if (finding.id && docViewer) {
      row.classList.add('is-clickable');
      row.addEventListener('click', (event) => {
        const target = event.target;
        if (target.closest('input, select, textarea, .finding-conflict')) return;
        const button = target.closest('button');
        if (button && !button.classList.contains('finding-title')) return;
        toggleDoc(finding.id);
      });
    }
    return row;
  }

  /**
   * 本次会话已经复核掉的信任类待办。
   * 真实栈 verify 会重算内容哈希，重查后 unverified / hash-mismatch 会自动消失；
   * demo 的假实现只改内存里的 trust、不改哈希，这里按同一语义在本地收口
   *（刷新页面就回到服务端的真实结果，不会永久藏住什么）。
   */
  function resolvedByLocalVerify(finding) {
    if (!finding?.id || !state.verified.has(finding.id)) return false;
    return finding.check === 'unverified' || finding.check === 'hash-mismatch';
  }

  /** 列表变了以后清掉已经不存在的勾选（否则批量会带上已经不在队列里的条目）。 */
  function prunePicks(list) {
    const valid = new Set(
      list.filter((finding) => finding.id && !state.ignored.has(keyOf(finding))).map((finding) => keyOf(finding)),
    );
    for (const key of [...state.picks]) {
      if (!valid.has(key)) state.picks.delete(key);
    }
  }

  /** 当前要展示的 findings：raw（快照原样）与 findings（扣掉本会话已复核的）。 */
  function currentFindings() {
    const rawFindings = Array.isArray(state.lint?.findings) ? state.lint.findings : [];
    return { rawFindings, findings: rawFindings.filter((finding) => !resolvedByLocalVerify(finding)) };
  }

  /** 顶部计数（待办 / 错误 / 提示）。按当前列表算，避免「计数 4 条列表 3 条」。 */
  function renderSummary() {
    const { rawFindings, findings } = currentFindings();
    const counts = { errors: 0, todos: 0, hints: 0 };
    for (const finding of findings) {
      const level = finding.level || 'hint';
      if (level === 'error') counts.errors += 1;
      else if (level === 'todo') counts.todos += 1;
      else counts.hints += 1;
    }
    const summary = findings.length === rawFindings.length ? state.lint?.summary || counts : counts;
    summaryEl.textContent = `待办 ${summary.todos ?? 0} · 错误 ${summary.errors ?? 0} · 提示 ${summary.hints ?? 0}`;
  }

  /** 时间行：上次检查 + 后台核对状态（静默，不弹 toast、不拦按钮）。 */
  function renderMeta() {
    const at = state.lint?.at ? `上次检查 ${formatAt(state.lint.at)}` : '还没有检查结果';
    if (state.syncing && state.lint) metaLine.textContent = `${at} · 正在核对最新状态…`;
    else if (state.syncError) metaLine.textContent = `${at} · 后台重查失败：${state.syncError}`;
    else metaLine.textContent = at;
    metaLine.classList.toggle('is-warn', Boolean(state.syncError));
  }

  function render() {
    const { findings } = currentFindings();
    prunePicks(findings);
    const ignoredCount = findings.filter((finding) => state.ignored.has(keyOf(finding))).length;
    // 后台静默重查也在走 render：列表节点会整块重建，但用户滚到一半的位置要保住。
    const scroller = root.closest('.side-body');
    const scrollTop = scroller ? scroller.scrollTop : 0;
    groupsBox.replaceChildren();
    renderSummary();
    renderMeta();

    for (const { level, label, lamp } of LEVELS) {
      const items = findings.filter((finding) => (finding.level || 'hint') === level);
      const group = el('section', `review-group is-${level}`);
      group.dataset.level = level;
      const head = el('div', 'review-group-head');
      head.append(el('h4', null, label));
      head.append(el('span', 'group-count', String(items.length)));
      if (lamp) head.append(el('span', `lamp ${lamp}`));
      group.append(head);

      const visible = items.filter((finding) => !state.ignored.has(keyOf(finding)));
      if (!visible.length) {
        // 「错误 / 提示」这类分组空了就写「空」（不要「没有」，读起来像还缺东西）。
        group.append(el('p', 'group-empty muted', items.length ? '已全部忽略' : '空'));
      } else {
        const list = el('ul', 'finding-list');
        for (const finding of visible) {
          const row = findingRow(finding);
          list.append(row);
        }
        group.append(list);
      }
      groupsBox.append(group);
    }

    const visibleCount = findings.filter((finding) => !state.ignored.has(keyOf(finding))).length;
    emptyBox.hidden = visibleCount !== 0;
    if (!findings.length) {
      emptyBox.hidden = false;
      emptyBox.textContent = '没有待确认事项。';
    } else if (!visibleCount) {
      emptyBox.hidden = false;
      emptyBox.textContent = '没有待确认事项（剩余的都已忽略）。';
    }

    restoreBar.hidden = ignoredCount === 0;
    restoreBtn.textContent = `恢复已忽略（${ignoredCount}）`;
    errorBox.hidden = !state.error;
    errorBox.textContent = state.error || '';
    renderDeep();
    syncDocRows();
    // 只把忙碌态刷到新 DOM 上，不清忙碌态（清理由 setBusy(null) 负责）。
    applyBusyUi();
    // 列表重建后把滚动位置放回去（后台重查不该把用户滚到一半的清单弹回顶部）。
    if (scroller) scroller.scrollTop = scrollTop;
  }

  /** 深度检查的元信息：成本小字 + 上次检查时间（有就显示）。 */
  function renderDeepMeta() {
    const suggestions = Array.isArray(state.deep?.suggestions) ? state.deep.suggestions : [];
    const at = state.deepAt || (suggestions.length ? state.lint?.at : '');
    deepAtLine.hidden = !at;
    deepAtLine.textContent = at ? `上次深度检查 ${formatAt(at)}` : '';
  }

  function renderDeep() {
    renderDeepMeta();
    const suggestions = state.deep?.suggestions || [];
    deepList.hidden = suggestions.length === 0;
    deepList.replaceChildren();
    for (const suggestion of suggestions) {
      const row = el('li', 'deep-item');
      row.dataset.kind = suggestion.kind || '';
      const head = el('div', 'deep-item-head');
      head.append(el('span', 'deep-kind', suggestion.kind === 'conflict' ? '矛盾' : '缺失'));
      if (suggestion.topic) head.append(el('span', 'deep-topic', suggestion.topic));
      row.append(head);
      const pages = (suggestion.pages || []).filter(Boolean);
      if (pages.length) {
        const list = el('div', 'deep-pages');
        for (const id of pages) {
          const chip = el('button', 'chip', getTitle(id) || id);
          chip.type = 'button';
          chip.dataset.pageId = id;
          chip.setAttribute('aria-label', `打开建议涉及的页面：${getTitle(id) || id}`);
          chip.addEventListener('click', () => toggleDoc(id));
          list.append(chip);
        }
        row.append(list);
      }
      if (suggestion.detail) row.append(el('p', 'deep-detail', suggestion.detail));
      // 深度检查只出建议（不写盘）；要落地就让用户把一段「修复指令」复制给 DSH 的 Agent。
      const actions = el('div', 'deep-item-actions');
      const copy = el('button', 'btn btn-sm deep-copy', '复制修复指令');
      copy.type = 'button';
      copy.dataset.act = 'copy-fix';
      copy.title = '复制一段可直接粘给 DSH Agent 的中文指令';
      copy.setAttribute('aria-label', `复制「${suggestion.topic || '这条建议'}」的修复指令`);
      copy.addEventListener('click', () => copyFixInstruction(suggestion, copy));
      actions.append(copy);
      row.append(actions);
      deepList.append(row);
    }
  }

  // ───────────────────────── 深度建议：复制修复指令 ─────────────────────────

  /** 拼一段可直接粘给 DSH Agent 的中文指令：问题类型 / 页面 id / 原文 / 硬约束。 */
  function buildFixInstruction(suggestion) {
    const kind = String(suggestion?.kind || '');
    const kindLabel = kind === 'conflict' ? '页面矛盾（conflict）' : kind === 'missing' ? '缺失页面 / 概念（missing）' : '深度检查建议';
    const pages = (Array.isArray(suggestion?.pages) ? suggestion.pages : []).filter(Boolean);
    const lines = [
      '请按下面这条「深度检查建议」修正 wiki-brain 知识库。',
      '',
      `【问题类型】${kindLabel}`,
      `【涉及页面 id】${pages.length ? pages.join('、') : '（建议里没有给出页面 id，请先问我要）'}`,
    ];
    if (pages.length) {
      lines.push(`【涉及页面标题】${pages.map((id) => `${id}（${getTitle(id) || id}）`).join('、')}`);
    }
    if (suggestion?.topic) lines.push(`【主题】${suggestion.topic}`);
    if (suggestion?.detail) lines.push(`【建议原文】${suggestion.detail}`);
    lines.push(
      '',
      '硬约束（必须遵守）：',
      '1. 只允许改动上述页面或新建页面，不要动其它页面。',
      '2. 动笔前先用 wiki_read 读一遍上述页面的原文。',
      '3. 写库必须走 wiki_ingest，不要手写文件、不要自己 git commit。',
      '4. 写入前先把计划 / 改动点列给我确认，我确认后再执行。',
      '5. 不要改正文里与这条建议无关的内容。',
      '6. 改完跑 wiki_lint，把检查结果贴给我。',
    );
    return lines.join('\n');
  }

  /** 剪贴板不可用时的兜底：把指令展开成可全选的文本（并记下最近一次内容）。 */
  const copyLayer = el('div', 'fix-copy-layer');
  copyLayer.hidden = true;
  const copyCard = el('div', 'fix-copy-card');
  copyCard.setAttribute('role', 'dialog');
  copyCard.setAttribute('aria-label', '修复指令（剪贴板不可用，请手动复制）');
  const copyTitle = el('h4', 'fix-copy-title', '修复指令');
  const copyHint = el('p', 'fix-copy-hint muted', '剪贴板不可用：下面这段已默认选中，请手动复制（Ctrl+C / ⌘C）。');
  const copyArea = el('textarea', 'fix-copy-text');
  copyArea.readOnly = true;
  copyArea.spellcheck = false;
  copyArea.setAttribute('aria-label', '修复指令全文（可全选复制）');
  const copyActions = el('div', 'fix-copy-actions');
  const copyRetry = el('button', 'btn btn-sm', '再试一次复制');
  copyRetry.type = 'button';
  const copyClose = el('button', 'btn btn-sm', '关闭');
  copyClose.type = 'button';
  copyActions.append(copyRetry, copyClose);
  copyCard.append(copyTitle, copyHint, copyArea, copyActions);
  copyLayer.append(copyCard);
  document.body.append(copyLayer);

  function closeCopyLayer() {
    copyLayer.hidden = true;
  }

  function openCopyLayer(text) {
    copyArea.value = text;
    copyLayer.hidden = false;
    requestAnimationFrame(() => {
      copyArea.focus();
      copyArea.select();
    });
  }

  copyClose.addEventListener('click', () => closeCopyLayer());
  copyLayer.addEventListener('click', (event) => {
    if (event.target === copyLayer) closeCopyLayer();
  });
  // Esc 关掉兜底弹层（捕获阶段，先于壳的 Esc 处理，避免连侧栏一起关）。
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || copyLayer.hidden) return;
      event.preventDefault();
      event.stopPropagation();
      closeCopyLayer();
    },
    true,
  );
  copyRetry.addEventListener('click', async () => {
    if (await writeClipboard(copyArea.value)) {
      closeCopyLayer();
      notify('已复制，粘贴给 DSH 的 Agent 即可执行', 'ok');
    } else {
      copyHint.textContent = '还是不行：请在上面手动全选（Ctrl+A）后复制。';
      copyArea.focus();
      copyArea.select();
    }
  });

  /** 老浏览器的复制路径：临时 textarea + execCommand。 */
  function legacyCopy(text) {
    const area = el('textarea', 'clipboard-shim');
    area.value = text;
    area.setAttribute('readonly', 'readonly');
    area.setAttribute('aria-hidden', 'true');
    document.body.append(area);
    let ok = false;
    try {
      area.select();
      area.setSelectionRange(0, text.length);
      ok = typeof document.execCommand === 'function' && document.execCommand('copy');
    } finally {
      area.remove();
    }
    return Boolean(ok);
  }

  /** 先试 Clipboard API，失败降级 execCommand；都失败返回 false（调用方展开可全选弹层）。 */
  async function writeClipboard(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      /* 非安全上下文 / 没授权：继续走降级 */
    }
    try {
      return legacyCopy(text);
    } catch {
      return false;
    }
  }

  /** 复制按钮的就地反馈：文案短暂变成「已复制」（不用只靠底部 toast）。 */
  function flashCopyButton(button, text) {
    if (!button) return;
    if (!button.dataset.label) button.dataset.label = button.textContent || '复制修复指令';
    button.textContent = text;
    button.classList.add('is-copied');
    setTimeout(() => {
      button.textContent = button.dataset.label || '复制修复指令';
      button.classList.remove('is-copied');
    }, 1800);
  }

  async function copyFixInstruction(suggestion, button) {
    const text = buildFixInstruction(suggestion);
    if (await writeClipboard(text)) {
      flashCopyButton(button, '已复制');
      notify('已复制，粘贴给 DSH 的 Agent 即可执行', 'ok');
      return;
    }
    openCopyLayer(text);
    flashCopyButton(button, '请手动复制');
    notify('剪贴板不可用：已把指令展开，请手动全选复制', 'info');
  }

  // ───────────────────────── 取数 ─────────────────────────

  /** 取数代次：后发起的那次才算数（后台静默重查 / 显式重查 / 深度检查之间不互相覆盖）。 */
  let fetchSeq = 0;

  /**
   * 取一份检查结果（缓存优先；缓存比「页面最后重建时间」还旧就重查）。
   * 只负责取数，不碰忙碌态 —— 这样忙碌态里的「复核后刷新」不再被 busy 守卫挡掉。
   */
  async function fetchLint({ force = false } = {}) {
    let lint = null;
    if (!force) {
      const cached = await api.lintCached();
      lint = cached?.result || null;
    }
    // 缓存比「页面最后重建时间」还旧 → 知识库变了（导入、外部编辑），直接重查，
    // 避免拿旧数字骗人（知识库从几十页长到几百页时，待办数会一直是旧值）。
    const status = typeof getStatus === 'function' ? getStatus() : null;
    const lastIndexedAt = Date.parse(String(status?.lastIndexedAt || ''));
    const lintAt = Date.parse(String(lint?.at || ''));
    const staleCache = Boolean(lint) && Number.isFinite(lastIndexedAt) && Number.isFinite(lintAt) && lintAt < lastIndexedAt;
    if (!lint || staleCache) lint = await api.lint(false);
    return lint;
  }

  async function load({ force = false } = {}) {
    // 用户在忙碌态里点「重新检查」：给一句提示，不能静默不动。
    if (blockedByBusy()) return;
    const seq = ++fetchSeq; // 作废在途的后台静默重查，避免旧结果盖住新的
    state.error = null;
    setBusy('load');
    try {
      const lint = await fetchLint({ force });
      if (seq !== fetchSeq) return;
      state.lint = lint;
      if (!state.deep && lint?.deep?.suggestions) state.deep = lint.deep;
      render();
    } catch (error) {
      if (seq !== fetchSeq) return;
      state.error = error?.message || '检查失败';
      render();
      notify(state.error, 'bad');
    } finally {
      setBusy(null);
    }
  }

  /**
   * 后台静默重跑一次 lint：**不**进入忙碌态、不清空列表、不抢滚动位置。
   * 回来后整表替换（列表与计数跟真实状态对齐）；失败时保留上一份快照并在时间行上明说。
   * @returns {Promise<any|null>} 新的 lint 结果；失败 / 被更新的请求取代时为 null
   */
  async function silentRecheck() {
    if (state.busy) return null;
    const seq = ++fetchSeq;
    state.syncing = true;
    state.syncError = '';
    renderMeta();
    try {
      const lint = await api.lint(false);
      if (seq !== fetchSeq) return null;
      state.syncing = false;
      state.lint = lint;
      if (!state.deep && lint?.deep?.suggestions) state.deep = lint.deep;
      state.error = null;
      render();
      return lint;
    } catch (error) {
      if (seq !== fetchSeq) return null;
      const message = error?.message || '检查失败';
      if (!state.lint) {
        // 一份结果都没有：这不算「静默」，得明说。
        state.syncing = false;
        state.error = message;
        render();
        notify(message, 'bad');
      } else {
        state.syncing = false;
        state.syncError = message;
        renderMeta();
      }
      return null;
    }
  }

  /** 复核 / 打开文档后，隔一小会儿把列表与真实状态对齐（同一批动作只重查一次）。 */
  const scheduleSilentRecheck = debounce(() => {
    if (!state.busy) silentRecheck();
  }, 400);

  /**
   * 打开待确认面板：先用缓存 / 上次结果立刻上屏（快），随后后台静默重跑 lint。
   * 不再「只在 lastIndexedAt 变化时才重查」——那样复核后的列表会一直停在旧快照上。
   */
  async function openPanel() {
    if (state.busy) return null;
    if (!state.lint) {
      try {
        const cached = await api.lintCached();
        const result = cached?.result || null;
        if (result) {
          state.lint = result;
          if (!state.deep && result.deep?.suggestions) state.deep = result.deep;
          render();
        }
      } catch {
        /* 缓存读不到就等下面的全量重查 */
      }
    } else {
      render();
    }
    return silentRecheck();
  }

  async function deepCheck() {
    if (blockedByBusy()) return;
    const seq = ++fetchSeq;
    state.error = null;
    setBusy('deep');
    try {
      const lint = await api.lint(true);
      if (seq !== fetchSeq) return;
      state.lint = lint;
      state.deep = lint?.deep || { suggestions: [] };
      state.deepAt = new Date().toISOString();
      render();
      const count = state.deep.suggestions?.length || 0;
      notify(count ? `深度检查完成，得到 ${count} 条建议` : '深度检查完成，没有新的建议', 'ok');
    } catch (error) {
      if (seq !== fetchSeq) return;
      state.error = error?.message || '深度检查失败';
      render();
      notify(state.error, 'bad');
    } finally {
      setBusy(null);
    }
  }

  recheck.addEventListener('click', () => load({ force: true }));
  restoreBtn.addEventListener('click', () => {
    state.ignored.clear();
    writeIgnored(state.ignored);
    render();
    notify('已恢复忽略的条目', 'info');
  });
  deepBtn.addEventListener('click', () => deepCheck());

  // 文档面板被 × / Esc / 切页关掉时，行上的「正在查看」样式一起清掉。
  const viewerEl = docViewer?.element || null;
  if (viewerEl && typeof MutationObserver === 'function') {
    const observer = new MutationObserver(() => {
      if (!docViewer.isOpen()) syncDocRows();
    });
    observer.observe(viewerEl, { attributes: true, attributeFilter: ['hidden', 'class'] });
  }

  // 切到别的页 / 关面板时收起文档内容（main.js 只在回星图时 close，页与页之间要这里收）。
  bus?.on?.('nav', ({ name, open } = {}) => {
    if (!open || name !== 'review') {
      docViewer?.close();
      // 正在问复核人姓名时切走 = 取消（不留一个悬空对话框盖在新面板上）。
      if (dialogResolve) closeReviewerDialog('');
      closeCopyLayer();
    }
  });

  return {
    element: root,
    state,
    /** 打开面板：缓存先上屏 → 后台静默重跑 lint（列表 / 计数与真实状态对齐）。 */
    open() {
      return openPanel();
    },
    reload: load,
    deepCheck,
    /** 供 e2e / 调试驱动：直接复核某页（缺名字时走就地姓名框）。 */
    verify(id, options) {
      return verifyPage(id, options);
    },
    /** 供 e2e / 调试驱动：在文档面板里看某页（再点同一页则关闭）。 */
    openPage(id, { focusVerify = false } = {}) {
      return toggleDoc(id, { focusVerify });
    },
    get lint() {
      return state.lint;
    },
    get ignored() {
      return state.ignored;
    },
  };
}
