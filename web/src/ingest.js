// 资料导入面板（B2b）。挂载点：`#import-mount`（`web/index.html` 左侧「资料」）。
//
// 约定 §6 / 设计文档 §5.1：
//   - `GET /raw` 列出 `raw/` 下的文件（文件名 / 大小 / 修改时间 / 是否已编译）。
//   - 预览 = `POST /ingest { path, dryRun: true, stream: false }` → 规划（新建 / 更新 / 矛盾）。
//   - 写入 = `POST /ingest { path, stream: true }` 走 SSE：`progress` 多次 → `result`，出错 `error`。
//   - 幂等：`skipped: true` 时提示「这份资料没变过，已经编译过了」，写入结果里标「跳过」。
//   - 写入成功后 `bus.emit('request:refresh')`，让星图与状态条跟着刷新。
//   - `?demo=1` 用 `demo-data.js` 的假 raw 列表与假规划，不发任何网络请求。
//
// 交互（本轮改造）：
//   - 勾选文件行 = 批量选择；批量条的「预览 / 写入」对勾选的文件逐份执行。
//   - 点文件行本身 = 在右侧「文档内容」面板（docViewer）查看这份资料的原文，
//     再点同一份关闭、点另一份直接切换；行上留「正在查看」样式，与勾选区分。
//   - 内容来自 `GET /raw/file?path=<raw/…>`；`?demo=1` 没有后端，用内置示例内容兜底。
//
// 说明：`web/src/api.js` 的 `ingest()` 固定 `stream: true`，而预览要求 `stream: false`、
// 写入要拿 `error.retryable`；api.js 不在本批写作用域，所以这里按契约直接用 fetch
// 实现这两个请求（错误形状、401 处理与 api.js 保持一致）。

import { el, formatBytes, formatAt } from './util.js';
import { demoIngestPlan, demoIngestRun } from './demo-data.js';

const API_BASE = '/api/wiki-brain';

function errorText(error) {
  if (error?.name === 'UnauthorizedError') return '登录状态已失效，请刷新页面';
  return error?.message || '操作失败';
}

/** 把 payload 的错误统一成带 retryable 的 Error。 */
function apiError(payload, fallback, { retryable = false } = {}) {
  const frame = payload?.error || payload || {};
  const error = new Error(frame.message || fallback);
  error.code = frame.code || 'API_ERROR';
  error.retryable = frame.retryable ?? retryable;
  // 服务端会把异常堆栈与写页校验明细一起带回来（本机单用户，便于排查），拼成可复制的详情。
  const parts = [];
  if (typeof frame.pageId === 'string' && frame.pageId !== '') parts.push(`页面：${frame.pageId}`);
  if (Array.isArray(frame.errors) && frame.errors.length > 0) {
    parts.push(
      '校验错误：\n' +
        frame.errors
          .map((item, index) => `${index + 1}. ${item?.code ? `[${item.code}] ` : ''}${item?.message ?? item}`)
          .join('\n'),
    );
  }
  if (typeof frame.stack === 'string' && frame.stack !== '') parts.push(frame.stack);
  error.detail = parts.join('\n\n');
  return error;
}

export function createIngestPanel({ api, bus, demo = false, docViewer = null, notify = () => {} }) {
  const mount = document.getElementById('import-mount');
  const base = api.base || API_BASE;
  const kbSuffix = api.kb ? '?kb=' + encodeURIComponent(api.kb) : '';

  const state = {
    files: [],
    /** 批量选中的文件路径（勾选框）。 */
    picks: new Set(),
    /** 正在「文档内容」面板里查看的文件路径（与勾选无关）。 */
    viewing: null,
    /** 批量进度：{ mode:'preview'|'write', index, total, path } */
    batch: null,
    /** 批量结果：{ mode, rows:[{path, ok, create, update, conflicts, errors, skipped, pages}] } */
    batchResult: null,
    busy: null, // 'load' | 'batch-preview' | 'batch-write' | 'import' | null
    /** 批量执行中点了「停止」：当前这份写完后不再继续下一份。 */
    stopRequested: false,
    error: null,
    progress: { done: 0, total: 0, pageId: null, tokens: { input: 0, output: 0 } },
    history: [],
  };

  const root = el('div', 'panel panel-import');
  if (!mount) return { open() {}, element: root, state };

  function endpoint(path, query = '') {
    const suffix = query || kbSuffix;
    return base + path + suffix;
  }

  async function requestJson(path, body) {
    let res;
    try {
      res = await fetch(endpoint(path), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
        credentials: 'same-origin',
      });
    } catch (error) {
      const failure = new Error('网络请求失败：' + (error?.message || '未知错误'));
      failure.code = 'NETWORK';
      failure.retryable = true;
      throw failure;
    }
    if (res.status === 401) {
      window.dispatchEvent(new CustomEvent('wiki-brain:unauthorized'));
      throw Object.assign(new Error('登录状态已失效，请刷新页面'), { name: 'UnauthorizedError' });
    }
    let payload = null;
    try {
      payload = await res.json();
    } catch {
      /* 非 JSON 响应由下面按状态码处理 */
    }
    if (!res.ok || payload?.ok === false) {
      throw apiError(payload, `请求失败（HTTP ${res.status}）`, { retryable: res.status >= 500 });
    }
    return payload || {};
  }

  /** 写入：SSE `progress`… → `result`；`error` 事件带 retryable。 */
  async function streamIngest(path, onProgress) {
    let res;
    try {
      res = await fetch(endpoint('/ingest'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
        body: JSON.stringify({ path, stream: true }),
        credentials: 'same-origin',
      });
    } catch (error) {
      const failure = new Error('网络请求失败：' + (error?.message || '未知错误'));
      failure.code = 'NETWORK';
      failure.retryable = true;
      throw failure;
    }
    if (res.status === 401) {
      window.dispatchEvent(new CustomEvent('wiki-brain:unauthorized'));
      throw Object.assign(new Error('登录状态已失效，请刷新页面'), { name: 'UnauthorizedError' });
    }
    if (!res.ok || !res.body) {
      let payload = null;
      try {
        payload = await res.json();
      } catch {
        /* 非 JSON */
      }
      throw apiError(payload, `请求失败（HTTP ${res.status}）`, { retryable: res.status >= 500 });
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let result = null;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const chunk = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        let event = 'message';
        const dataLines = [];
        for (const rawLine of chunk.split('\n')) {
          const line = rawLine.replace(/\r$/, '');
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        if (!dataLines.length) continue;
        let payload;
        try {
          payload = JSON.parse(dataLines.join('\n'));
        } catch {
          continue;
        }
        if (event === 'progress') onProgress?.(payload);
        else if (event === 'result') result = payload;
        else if (event === 'error') throw apiError({ error: payload }, '导入失败', { retryable: true });
      }
    }
    if (!result) {
      const failure = new Error('导入流没有返回结果');
      failure.retryable = true;
      throw failure;
    }
    return result;
  }

  // ───────────────────────── DOM 骨架 ─────────────────────────

  // 工具条分两行：第一行是「raw/ 里有多少文件 + 刷新」，第二行是两个等宽的导入入口。
  // （挤在一行里，窄窗口下按钮会被压成两行字，看着很乱。）
  const rawHead = el('div', 'panel-toolbar');
  const rawTop = el('div', 'panel-toolbar-row');
  const rawCount = el('span', 'panel-count', '正在读取 raw/…');
  const refreshBtn = el('button', 'btn btn-sm btn-icon', '刷新');
  refreshBtn.type = 'button';
  refreshBtn.dataset.act = 'refresh-raw';
  refreshBtn.setAttribute('aria-label', '重新读取 raw/ 下的文件');
  rawTop.append(rawCount, refreshBtn);

  // 从本机导入：选文件（可多选）或选一个文件夹，复制进 <知识库>/raw/。
  // 浏览器拿不到“任意路径字符串”，所以走系统文件选择器；同名文件一律跳过（不覆盖）。
  const importRow = el('div', 'panel-toolbar-row panel-toolbar-import');
  const importBtn = el('button', 'btn btn-sm', '导入文件');
  importBtn.type = 'button';
  importBtn.dataset.act = 'import-files';
  importBtn.setAttribute('aria-label', '从本机选择一个或多个文件，复制进知识库的 raw/ 目录');
  const importDirBtn = el('button', 'btn btn-sm', '导入文件夹');
  importDirBtn.type = 'button';
  importDirBtn.dataset.act = 'import-dir';
  importDirBtn.setAttribute('aria-label', '从本机选择一个文件夹，把里面的资料（含子目录）复制进 raw/');
  importRow.append(importBtn, importDirBtn);

  // 批量：勾选多份资料，顺序预览 / 顺序写入（同一知识库的写入本来就是串行的，
  // 一份一份来才能保证同名页不被并发覆盖）。
  //
  // 布局（本轮改造）：一行放完 —— 左边「全选 + 已选 N 份」，右边是「预览 | 写入 | 清空」
  // 三段首尾相连的分段按钮组（共用一条边框、只在最左/最右圆角，段间用 1px 分隔线）。
  // 372px 侧栏下三段各约 78px，等宽铺满剩余宽度，不换行、不溢出。
  const batchRow = el('div', 'panel-toolbar-row panel-batch');
  batchRow.dataset.role = 'batch-bar';
  // 「全选」和「清空」合成一个按钮：默认全选，全选后变成「取消全选」。
  const batchAll = el('button', 'btn btn-sm', '全选');
  batchAll.type = 'button';
  batchAll.dataset.act = 'batch-all';
  batchAll.setAttribute('aria-pressed', 'false');
  batchAll.setAttribute('aria-label', '全选或取消全选待编译资料');
  const batchCount = el('span', 'panel-count', '已选 0 份');
  batchCount.dataset.batchCount = 'true';
  const batchPreview = el('button', 'btn btn-sm', '预览');
  batchPreview.type = 'button';
  batchPreview.dataset.act = 'batch-preview';
  batchPreview.setAttribute('aria-label', '对勾选的资料逐份做计划：只预览，不写入');
  const batchWrite = el('button', 'btn btn-sm btn-primary', '写入');
  batchWrite.type = 'button';
  batchWrite.dataset.act = 'batch-write';
  batchWrite.setAttribute('aria-label', '对勾选的资料逐份编译并写入知识库');
  const batchDelete = el('button', 'btn btn-sm btn-danger', '删除');
  batchDelete.type = 'button';
  batchDelete.dataset.act = 'batch-delete';
  batchDelete.setAttribute('aria-label', '从 raw/ 删除勾选的资料（已生成的页面会保留）');
  // 分段按钮组：只有外层一条边框，三个按钮贴在同一个矩形里（不留 gap）。
  const batchSeg = el('div', 'batch-seg');
  batchSeg.setAttribute('role', 'group');
  batchSeg.setAttribute('aria-label', '批量操作：预览 / 写入 / 删除');
  batchSeg.append(batchPreview, batchWrite, batchDelete);
  batchRow.append(batchAll, batchCount, batchSeg);

  rawHead.append(rawTop, importRow, batchRow);

  const fileInput = el('input');
  fileInput.type = 'file';
  fileInput.multiple = true;
  fileInput.accept = '.md,.txt,.csv,.json,.log,.docx,.xlsx,.pdf,.png,.jpg,.jpeg,.webp,.gif';
  fileInput.hidden = true;
  fileInput.id = 'raw-import-files';
  const dirInput = el('input');
  dirInput.type = 'file';
  dirInput.multiple = true;
  dirInput.hidden = true;
  dirInput.id = 'raw-import-dir';
  dirInput.setAttribute('webkitdirectory', '');
  dirInput.setAttribute('directory', '');
  dirInput.accept = fileInput.accept;

  const importStatus = el('p', 'panel-status', '');
  importStatus.hidden = true;

  const rawList = el('ul', 'raw-list');
  const rawEmpty = el('p', 'panel-empty muted', 'raw/ 里还没有资料：用上面的「从本机导入…」选文件，或手工把文件放进知识库的 raw/ 目录后刷新。');
  rawEmpty.hidden = true;

  const statusLine = el('p', 'panel-status', '');
  statusLine.hidden = true;

  const progressBox = el('section', 'import-progress');
  progressBox.hidden = true;
  const progressBar = el('div', 'progress-bar');
  const progressFill = el('span', 'progress-fill');
  progressBar.append(progressFill);
  const progressText = el('p', 'progress-text', '');
  const progressPage = el('p', 'progress-page muted', '');
  // 「停止」= 当前这份写完后停（不影响已经提交的份）；想立即停可以刷新网页。
  const stopBtn = el('button', 'btn btn-sm batch-stop', '停止');
  stopBtn.type = 'button';
  stopBtn.hidden = true;
  stopBtn.dataset.act = 'batch-stop';
  stopBtn.setAttribute('aria-label', '停止批量执行：当前这份写完后停止');
  stopBtn.title = '点一下：当前这份写完后停止；想立刻停下可刷新网页（当前这份会作废）';
  progressBox.append(progressBar, progressText, progressPage, stopBtn);

  const historyBox = el('section', 'history-box');
  historyBox.hidden = true;

  const batchBox = el('section', 'batch-box');
  batchBox.hidden = true;

  // 结果 / 进度条：放在批量条紧下方、文件列表上方 —— 点完预览 / 写入第一屏就能看见，
  // 并在面板滚动区（.side-body）里 sticky，往下翻到列表底部仍然贴在顶部。
  // （以前挂在列表最底部，用户根本滚不到那儿。）
  const resultDock = el('div', 'batch-dock');
  resultDock.hidden = true;
  resultDock.dataset.role = 'batch-result';
  resultDock.append(progressBox, batchBox);

  const errorBox = el('section', 'error-box');
  errorBox.hidden = true;

  // 顺序：工具栏 → 本机导入提示 → 执行结果条 → 错误 → 文件列表 → 本会话导入记录。
  // 结果条只在列表上方渲染一份，底部不再重复。
  root.append(rawHead, importStatus, resultDock, errorBox, rawList, rawEmpty, statusLine, historyBox);
  root.append(fileInput, dirInput);
  mount.replaceChildren(root);

  /** 结果条容器只在有进度或结果时露出（sticky 的空壳会白白占位）。 */
  function syncResultDock() {
    resultDock.hidden = batchBox.hidden && progressBox.hidden;
  }

  // ───────────────────────── 渲染 ─────────────────────────

  function setBusy(next) {
    state.busy = next;
    const disabled = Boolean(next);
    refreshBtn.disabled = disabled;
    for (const button of rawList.querySelectorAll('button')) button.disabled = disabled;
    root.setAttribute('aria-busy', String(disabled));
    for (const check of rawList.querySelectorAll('.raw-check')) check.disabled = disabled;
    renderBatchCount();
  }

  function showStatus(text, kind = 'info') {
    statusLine.hidden = !text;
    statusLine.textContent = text || '';
    statusLine.className = 'panel-status is-' + kind;
  }

  function showError(message, { retryable = false } = {}) {
    errorBox.hidden = false;
    errorBox.replaceChildren();
    errorBox.append(el('p', 'error-text', message));
    if (retryable) {
      const retry = el('button', 'btn btn-sm', '重试');
      retry.type = 'button';
      retry.dataset.act = 'retry-write';
      retry.setAttribute('aria-label', '重新写入这份资料');
      retry.addEventListener('click', () => {
        errorBox.hidden = true;
        write();
      });
      errorBox.append(retry);
    }
  }

  function clearError() {
    errorBox.hidden = true;
    errorBox.replaceChildren();
  }

  function renderFiles() {
    rawList.replaceChildren();
    const files = state.files;
    rawEmpty.hidden = files.length !== 0;
    rawCount.textContent = files.length ? `raw/ 下 ${files.length} 个文件` : 'raw/ 下没有文件';
    if (!files.length) {
      rawEmpty.hidden = false;
      renderBatchCount();
      syncViewing();
      return;
    }
    for (const file of files) {
      const li = el('li', 'raw-item' + (file.ingested ? ' is-ingested' : ''));
      li.dataset.path = file.path;
      // 行本身 = 查看内容（再点关闭）；左侧勾选框才是批量选择。两者互不干扰。
      const pick = el('button', 'raw-pick');
      pick.type = 'button';
      pick.dataset.path = file.path;
      pick.setAttribute('aria-pressed', 'false');
      pick.setAttribute('aria-label', `查看 ${file.path.replace(/^raw\//, '')} 的内容（再点一次关闭）`);
      const name = el('span', 'raw-name', file.path.replace(/^raw\//, ''));
      const meta = el('span', 'raw-meta', `${formatBytes(file.size)} · ${formatAt(file.mtime)}`);
      pick.append(name, meta);
      pick.addEventListener('click', () => toggleRawDoc(file));
      const check = el('input', 'raw-check');
      check.type = 'checkbox';
      check.dataset.path = file.path;
      check.checked = state.picks.has(file.path);
      check.setAttribute('aria-label', `勾选 ${file.path.replace(/^raw\//, '')} 以便批量处理`);
      check.addEventListener('change', () => {
        if (check.checked) state.picks.add(file.path);
        else state.picks.delete(file.path);
        renderBatchCount();
      });
      li.append(check);
      const badge = el('span', 'raw-badge', file.ingested ? '已编译' : '待编译');
      badge.title = file.ingested ? '已经编译成知识页' : '还没有编译进知识库';
      badge.dataset.ingested = String(Boolean(file.ingested));
      if (!file.ingested) badge.classList.add('is-new');
      li.append(pick, badge);
      rawList.append(li);
    }
    // 文件列表刷新后，已经不存在的路径不该继续占着勾选。
    const alive = new Set(files.map((file) => file.path));
    for (const path of [...state.picks]) if (!alive.has(path)) state.picks.delete(path);
    renderBatchCount();
    syncViewing();
  }

  /** 批量条上的计数与按钮可用性（勾选后「预览 / 写入」都要显强调色，不是灰的）。 */
  function renderBatchCount() {
    const count = state.picks.size;
    const idle = !state.busy;
    const pendingFiles = state.files.filter((file) => !file.ingested);
    const allPendingSelected = pendingFiles.length > 0 && pendingFiles.every((file) => state.picks.has(file.path));
    batchCount.textContent = `已选 ${count} 份`;
    batchAll.textContent = allPendingSelected ? '取消全选' : '全选待编译';
    batchAll.setAttribute('aria-pressed', String(allPendingSelected));
    batchAll.setAttribute('aria-label', allPendingSelected ? '取消勾选待编译资料' : '只勾选 raw/ 下待编译的资料');
    const ready = idle && count > 0;
    batchAll.disabled = !idle || pendingFiles.length === 0;
    batchPreview.disabled = !ready;
    batchWrite.disabled = !ready;
    batchDelete.disabled = !ready;
    batchPreview.classList.toggle('is-emph', ready);
    batchWrite.classList.toggle('is-emph', ready);
  }

  // ── 删除原始资料（二次确认；页面不删，只删 raw/ 文件与 manifest 记录） ──
  const deleteDialog = el('div', 'raw-del-dialog');
  deleteDialog.hidden = true;
  const delBackdrop = el('div', 'raw-del-backdrop');
  const delCard = el('div', 'raw-del-card');
  delCard.setAttribute('role', 'dialog');
  delCard.setAttribute('aria-modal', 'true');
  delCard.setAttribute('aria-label', '删除原始资料');
  const delTitle = el('h4', 'raw-del-title', '删除原始资料');
  const delHint = el('p', 'raw-del-hint muted', '');
  const delListBox = el('ul', 'raw-del-list');
  const delActions = el('div', 'raw-del-actions');
  const delCancel = el('button', 'btn btn-sm raw-del-cancel', '取消');
  delCancel.type = 'button';
  const delOk = el('button', 'btn btn-sm btn-danger raw-del-ok', '确认删除');
  delOk.type = 'button';
  delActions.append(delCancel, delOk);
  delCard.append(delTitle, delHint, delListBox, delActions);
  deleteDialog.append(delBackdrop, delCard);
  root.append(deleteDialog);
  let pendingDelete = [];

  function openDeleteDialog() {
    if (state.busy) return;
    const paths = [...state.picks];
    if (paths.length === 0) return;
    pendingDelete = paths;
    delHint.textContent = `将从 raw/ 删除 ${paths.length} 份资料；已生成的页面会保留（可在页面详情里删除）。`;
    delListBox.replaceChildren();
    for (const path of paths.slice(0, 10)) delListBox.append(el('li', null, path.replace(/^raw\//, '')));
    if (paths.length > 10) delListBox.append(el('li', 'muted', `等 ${paths.length} 份`));
    delOk.disabled = false;
    delOk.textContent = '确认删除';
    deleteDialog.hidden = false;
    delOk.focus();
  }

  function closeDeleteDialog() {
    deleteDialog.hidden = true;
    pendingDelete = [];
  }

  delBackdrop.addEventListener('click', closeDeleteDialog);
  delCancel.addEventListener('click', closeDeleteDialog);
  deleteDialog.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      closeDeleteDialog();
    }
  });
  delOk.addEventListener('click', async () => {
    if (pendingDelete.length === 0) return;
    const paths = [...pendingDelete];
    delOk.disabled = true;
    delOk.textContent = '正在删除…';
    setBusy('delete');
    try {
      const result = await api.deleteRaw(paths);
      const deleted = Array.isArray(result?.deleted) ? result.deleted.length : 0;
      const skipped = Array.isArray(result?.skipped) ? result.skipped : [];
      state.picks.clear();
      closeDeleteDialog();
      await loadRaw();
      notify(
        skipped.length ? `已删除 ${deleted} 份，${skipped.length} 份跳过` : `已删除 ${deleted} 份资料`,
        skipped.length ? 'bad' : 'ok',
      );
    } catch (error) {
      showError(errorText(error));
      notify(errorText(error), 'bad');
      delOk.disabled = false;
      delOk.textContent = '确认删除';
    } finally {
      setBusy(null);
    }
  });

  /** 复制到剪贴板：优先 navigator.clipboard，失败时退回隐藏 textarea（与 review 的降级一致）。 */
  function copyText(text) {
    const value = String(text ?? '');
    if (!value) return;
    const fallback = () => {
      const area = el('textarea', 'batch-copy-out');
      area.value = value;
      document.body.append(area);
      area.select();
      try {
        document.execCommand('copy');
      } catch {
        /* 忽略：用户可手动复制 */
      }
      area.remove();
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(value).then(
        () => notify('已复制', 'ok'),
        () => {
          fallback();
          notify('已复制（降级方式）', 'ok');
        },
      );
      return;
    }
    fallback();
    notify('已复制（降级方式）', 'ok');
  }

  /** 把毫秒格式化成「42s」/「3m20s」。 */
  function formatDuration(ms) {
    const total = Math.max(0, Math.round(Number(ms) / 1000));
    if (total < 60) return `${total}s`;
    return `${Math.floor(total / 60)}m${String(total % 60).padStart(2, '0')}s`;
  }

  /** 行尾的附加信息：耗时与截断重试（只在写入结果里出现）。 */
  function rowMetaSuffix(row) {
    const parts = [];
    if (Number.isFinite(row.ms)) parts.push(`耗时 ${formatDuration(row.ms)}`);
    if (Number(row.truncated) > 0) parts.push(`截断重试 ${row.truncated} 次`);
    return parts.length ? ` · ${parts.join(' · ')}` : '';
  }

  function copyBatchResult(result) {
    if (!result) return;
    const previewMode = result.mode === 'preview';
    const lines = [
      `wiki-brain ${previewMode ? '预览结果' : '写入结果'}（${new Date().toLocaleString()}）`,
      result.summary || '',
      '',
    ];
    for (const row of result.rows) {
      const parts = [
        row.path,
        row.ok
          ? (row.skipped
            ? '跳过（已编译过）'
            : `成功：新建 ${row.create || 0} / 更新 ${row.update || 0} / 矛盾 ${row.conflicts || 0}${rowMetaSuffix(row)}`)
          : `失败：${row.error || '未知错误'}`,
      ];
      if (!row.ok && row.detail) parts.push(String(row.detail));
      if (previewMode && row.ok && row.pages?.length) parts.push(`页面：${row.pages.join('、')}`);
      lines.push(parts.join('\n'), '');
    }
    copyText(lines.join('\n'));
  }

  function renderBatch(result) {
    state.batchResult = result || null;
    batchBox.hidden = !result;
    batchBox.replaceChildren();
    syncResultDock();
    if (!result) return;
    const previewMode = result.mode === 'preview';
    // 标题行：左边「结果标题 + 说明」，右边一个关闭按钮 —— 清空勾选后结果条会留着，
    // 靠它确认「本次结果已经过时」，而不是自己消失让人以为还在跑。
    const head = el('div', 'plan-head');
    const headMain = el('div', 'plan-head-main');
    headMain.append(el('h4', null, previewMode ? '预览结果' : '写入结果'));
    headMain.append(el('span', 'plan-note', previewMode ? '只是计划，还没有写入' : '已完成，星图与状态条已刷新'));
    const copyBtn = el('button', 'batch-copy', '复制结果');
    copyBtn.type = 'button';
    copyBtn.dataset.act = 'batch-copy';
    copyBtn.disabled = Boolean(state.busy);
    copyBtn.setAttribute('aria-label', '把这次的操作结果（含失败原因）复制到剪贴板');
    copyBtn.addEventListener('click', () => copyBatchResult(result));
    const dismiss = el('button', 'batch-close', '×');
    dismiss.type = 'button';
    dismiss.dataset.act = 'batch-dismiss';
    dismiss.disabled = Boolean(state.busy);
    dismiss.setAttribute('aria-label', '关闭这次的结果提示');
    dismiss.addEventListener('click', () => renderBatch(null));
    head.append(headMain, copyBtn, dismiss);
    batchBox.append(head);

    const totals = result.rows.reduce(
      (acc, row) => {
        acc.create += row.create || 0;
        acc.update += row.update || 0;
        acc.conflicts += row.conflicts || 0;
        if (row.ok) acc.ok += 1;
        return acc;
      },
      { ok: 0, create: 0, update: 0, conflicts: 0 },
    );
    const summaryText = `${previewMode ? '计划' : '写入'} ${result.rows.length} 份 · 成功 ${totals.ok} 份 · 新建 ${totals.create} 页 / 更新 ${totals.update} 页 / 矛盾 ${totals.conflicts} 处`;
    result.summary = summaryText;
    const summary = el('p', 'result-summary', summaryText);
    batchBox.append(summary);

    const list = el('ul', 'batch-list');
    for (const row of result.rows) {
      const li = el('li', 'batch-row' + (row.ok ? '' : ' is-error'));
      li.dataset.path = row.path;
      li.append(el('span', 'batch-name', row.path.replace(/^raw\//, '')));
      const baseNote = !row.ok
        ? row.error || '失败'
        : row.skipped
          ? '已编译过，跳过'
          : `新建 ${row.create || 0} / 更新 ${row.update || 0} / 矛盾 ${row.conflicts || 0}`;
      const note = row.ok && !row.skipped ? baseNote + rowMetaSuffix(row) : baseNote;
      const noteEl = el('span', 'batch-note', note);
      if (!row.ok) {
        // 失败原因完整保留：hover 显示全文，点击可复制单行（含堆栈）。
        noteEl.title = [note, row.detail].filter(Boolean).join('\n\n');
        noteEl.classList.add('is-copyable');
        noteEl.addEventListener('click', () => copyText([row.path, note, row.detail].filter(Boolean).join('\n\n')));
      }
      li.append(noteEl);
      // 预览时把会改动的页面列出来（点「写入」前想确认的就是这个）。
      if (previewMode && row.ok && row.pages?.length) {
        const shown = row.pages.slice(0, 3).join('、');
        li.append(el('p', 'batch-pages', row.pages.length > 3 ? `${shown} 等 ${row.pages.length} 页` : shown));
      }
      list.append(li);
    }
    batchBox.append(list);
  }

  // ───────────────── 文档内容（右侧 docViewer） ─────────────────

  /** 同步文件行的「正在查看」样式（勾选=批量选择，行本身=查看内容，两者互不影响）。 */
  function syncViewing() {
    const openId = docViewer && docViewer.isOpen() ? docViewer.current()?.id || null : null;
    state.viewing = openId;
    for (const item of rawList.querySelectorAll('.raw-item')) {
      const active = Boolean(openId) && item.dataset.path === openId;
      item.classList.toggle('is-viewing', active);
      item.querySelector('.raw-pick')?.setAttribute('aria-pressed', String(active));
    }
  }

  const BINARY_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.pdf', '.docx', '.xlsx']);

  function isBinaryExt(path) {
    return BINARY_EXTS.has(extOf(path));
  }

  /** 点文件行：在「文档内容」面板里看这份资料；再点同一份关闭，点另一份直接换。 */
  async function toggleRawDoc(file) {
    if (!docViewer) return;
    const path = file.path;
    const name = path.replace(/^raw\//, '');
    const meta = `${formatBytes(file.size)} · 更新于 ${formatAt(file.mtime)}`;
    if (docViewer.isOpen() && docViewer.current()?.id === path) {
      docViewer.toggle({ id: path });
      syncViewing();
      return;
    }
    clearError();
    showStatus('', 'info');
    docViewer.toggle({ id: path, title: name, meta, loading: true });
    syncViewing();
    let payload = null;
    try {
      payload = await readRawFile(path);
    } catch (error) {
      docViewer.update({ id: path, title: name, meta, error: '读取失败：' + errorText(error) });
      notify('读取 ' + name + ' 失败：' + errorText(error), 'bad');
      return;
    }
    const bytes = Number(payload?.bytes ?? file.size) || 0;
    const kind = payload?.kind || (isBinaryExt(path) ? 'binary' : 'text');
    const suffix = payload?.truncated ? ' · 内容较长，只显示前面一部分' : '';
    const metaFull = `${formatBytes(bytes)} · 更新于 ${formatAt(file.mtime)}${suffix}`;
    if (kind === 'binary') {
      docViewer.update({
        id: path,
        title: name,
        meta: metaFull,
        text: String(payload?.note || '这是二进制文件（图片 / PDF / Office 文档之类），没有可预览的文本内容。'),
      });
      return;
    }
    const text = String(payload?.text ?? '');
    if (text.trim() === '') {
      docViewer.update({ id: path, title: name, meta: metaFull, text: '（这个文件没有文本内容）' });
      return;
    }
    if (/\.(md|markdown)$/i.test(path)) docViewer.update({ id: path, title: name, meta: metaFull, markdown: text });
    else docViewer.update({ id: path, title: name, meta: metaFull, text });
  }

  /**
   * `GET /raw/file?path=raw/…` → `{ path, kind, bytes, mtime, truncated, text, note? }`。
   * 失败统一抛错（404 / 400 / 401 / 网络），由调用方在文档面板里显示「读取失败」。
   */
  async function readRawFile(path) {
    if (demo) return demoRawFile(path);
    let res;
    try {
      res = await fetch(rawFileUrl(path), { credentials: 'same-origin', headers: { accept: 'application/json' } });
    } catch (error) {
      throw Object.assign(new Error('网络请求失败：' + (error?.message || '未知错误')), { code: 'NETWORK' });
    }
    if (res.status === 401) {
      window.dispatchEvent(new CustomEvent('wiki-brain:unauthorized'));
      throw Object.assign(new Error('登录状态已失效，请刷新页面'), { name: 'UnauthorizedError' });
    }
    let payload = null;
    try {
      payload = await res.json();
    } catch {
      /* 非 JSON */
    }
    if (!res.ok || payload?.ok === false) throw apiError(payload, `请求失败（HTTP ${res.status}）`);
    return payload?.data || payload || {};
  }

  function rawFileUrl(path) {
    const target = `${base}/raw/file?path=${encodeURIComponent(path)}`;
    return api.kb ? `${target}&kb=${encodeURIComponent(api.kb)}` : target;
  }

  /** `?demo=1` 没有后端：用内置示例内容兜底，页面不报错、也能看到东西。 */
  function demoRawFile(path) {
    const files = Array.isArray(api._db?.raw) ? api._db.raw : [];
    const file = files.find((item) => item.path === path) || {};
    const bytes = Number(file.size) || 0;
    const name = path.replace(/^raw\//, '');
    if (isBinaryExt(path)) {
      return {
        path,
        kind: 'binary',
        bytes,
        truncated: false,
        text: '',
        note: '演示模式：这是二进制文件（图片 / PDF / Office 文档之类），没有可预览的文本内容。',
      };
    }
    // 演示库里有的资料编译成了 source 页：直接把那条示例页的正文拿来当「原文」。
    const pages = Array.isArray(api._db?.pages) ? api._db.pages : [];
    const page = pages.find((item) =>
      (item.sources || []).some((source) => String(source.resource || '').replace(/^\/+/, '') === path),
    );
    if (page) {
      const notice = `> 演示模式（?demo=1）：下面显示的是内置示例页面 \`${page.id}\` 的正文，不是 raw/ 下的真实文件。\n\n`;
      return { path, kind: 'text', bytes, truncated: false, text: notice + String(page.body || '') };
    }
    const text = [
      '> 演示模式（?demo=1）：离线演示页没有后端，「读取原文」接口不可用，这里用内置示例内容占位。',
      '',
      `**${name}**`,
      '',
      `- 路径：\`${path}\``,
      `- 大小：${bytes ? formatBytes(bytes) : '未知'}`,
      ...(file.mtime ? [`- 修改时间：${formatAt(file.mtime)}`] : []),
      '',
      '从 DSH 打开知识星图（不加 ?demo=1）时，这里会显示这份资料的真实内容。',
    ].join('\n');
    return { path, kind: 'text', bytes, truncated: false, text };
  }

  function renderProgress(progress) {
    const done = Number(progress?.done) || 0;
    const total = Number(progress?.total) || 0;
    const tokens = progress?.tokens || {};
    state.progress = { done, total, pageId: progress?.pageId || null, tokens };
    progressBox.hidden = false;
    syncResultDock();
    const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
    progressFill.style.width = percent + '%';
    progressBar.setAttribute('role', 'progressbar');
    progressBar.setAttribute('aria-valuemin', '0');
    progressBar.setAttribute('aria-valuemax', String(total || 0));
    progressBar.setAttribute('aria-valuenow', String(done));
    progressBar.setAttribute('aria-label', '导入进度');
    progressText.textContent = `已完成 ${done}/${total} 页 · 已花 token ${(Number(tokens.input) || 0) + (Number(tokens.output) || 0)}`;
    progressPage.textContent = progress?.pageId ? `当前页：${progress.pageId}` : '';
  }

  function renderHistory() {
    historyBox.hidden = state.history.length === 0;
    historyBox.replaceChildren();
    if (!state.history.length) return;
    historyBox.append(el('h4', null, `本次会话的导入记录（${state.history.length}）`));
    const list = el('ul', 'import-history');
    for (const entry of state.history) {
      const row = el('li', 'history-row');
      row.dataset.path = entry.path;
      row.append(el('span', 'history-name', entry.path.replace(/^raw\//, '')));
      row.append(el('span', 'history-summary', entry.summary));
      list.append(row);
    }
    historyBox.append(list);
  }

  // ───────────────────────── 动作 ─────────────────────────

  async function loadRaw() {
    if (state.busy) return;
    clearError();
    setBusy('load');
    rawCount.textContent = '正在读取 raw/…';
    try {
      const payload = api.mode === 'demo' ? await api.raw() : await fetchJson('/raw');
      state.files = Array.isArray(payload.files) ? payload.files : [];
      const pathEl = document.getElementById('import-raw-path');
      if (pathEl) {
        pathEl.textContent = typeof payload.rawDir === 'string' && payload.rawDir !== '' ? payload.rawDir : 'raw/';
        pathEl.title = pathEl.textContent;
      }
      renderFiles();
      showStatus('', 'info');
    } catch (error) {
      state.files = [];
      renderFiles();
      showError(errorText(error));
      notify(errorText(error), 'bad');
    } finally {
      setBusy(null);
    }
  }

  async function fetchJson(path) {
    let res;
    try {
      res = await fetch(endpoint(path), { credentials: 'same-origin', headers: { accept: 'application/json' } });
    } catch (error) {
      const failure = new Error('网络请求失败：' + (error?.message || '未知错误'));
      failure.code = 'NETWORK';
      throw failure;
    }
    if (res.status === 401) {
      window.dispatchEvent(new CustomEvent('wiki-brain:unauthorized'));
      throw Object.assign(new Error('登录状态已失效，请刷新页面'), { name: 'UnauthorizedError' });
    }
    let payload = null;
    try {
      payload = await res.json();
    } catch {
      /* 非 JSON */
    }
    if (!res.ok || payload?.ok === false) throw apiError(payload, `请求失败（HTTP ${res.status}）`);
    return payload || {};
  }

  /** 单份「只做计划」：返回 IngestResult（dryRun）。批量预览也走这里。 */
  async function fetchPlan(path) {
    if (demo) {
      const planned = demoIngestPlan(api._db, path);
      return {
        skipped: planned.skipped,
        reason: planned.reason,
        plan: planned.plan,
        errors: [],
        dryRun: true,
      };
    }
    return requestJson('/ingest', { path, dryRun: true, stream: false });
  }

  /** 单份「写入」：返回 IngestResult。批量写入一份一份走这里。 */
  async function runWriteStream(path, onProgress = () => {}) {
    if (demo) return demoWrite(path);
    return streamIngest(path, onProgress);
  }

  /** 演示模式：按这份资料的假规划逐页「写入」，顺便播一下进度条。 */
  function demoWrite(path) {
    const result = demoIngestRun(api._db, path, { dryRun: false });
    const total = (result.plan.create?.length || 0) + (result.plan.update?.length || 0);
    const pages = [...(result.plan.create || []), ...(result.plan.update || [])].map((page) => page.id);
    return new Promise((resolve) => {
      let done = 0;
      const tick = () => {
        done += 1;
        renderProgress({
          done,
          total,
          pageId: pages[done - 1] || null,
          tokens: { input: Math.round((result.tokens.input * done) / Math.max(1, total)), output: 0 },
        });
        if (done < Math.max(1, total)) setTimeout(tick, 260);
        else setTimeout(() => resolve(result), 220);
      };
      setTimeout(tick, 60);
    });
  }

  /** 顺序执行：勾选的文件一份一份预览 / 写入，失败不中断，最后汇总。 */
  async function runBatch(mode) {
    if (state.busy) return;
    const paths = [...state.picks];
    if (!paths.length) return;
    state.batch = { mode, index: 0, total: paths.length, path: paths[0] };
    state.stopRequested = false;
    stopBtn.hidden = false;
    stopBtn.disabled = false;
    stopBtn.textContent = '停止';
    renderBatch(null);
    clearError();
    setBusy(mode === 'preview' ? 'batch-preview' : 'batch-write');
    // 结果条出现在批量条下方；先把面板滚回顶部，保证第一屏就能看到进度与结果。
    scrollPanelTop();
    const rows = [];
    try {
      for (let index = 0; index < paths.length; index += 1) {
        const path = paths[index];
        state.batch = { mode, index, total: paths.length, path };
        showProgressText(`${mode === 'preview' ? '预览' : '写入'} ${index + 1}/${paths.length}：${path.replace(/^raw\//, '')}`);
        try {
          const result = mode === 'preview' ? await fetchPlan(path) : await runWriteStream(path);
          const plan = result.plan || {};
          const perf = result.performance || null;
          rows.push({
            path,
            ok: true,
            skipped: Boolean(result.skipped),
            create: (plan.create || []).length,
            update: (plan.update || []).length,
            conflicts: (plan.conflicts || []).length,
            // 写入耗时与截断重试次数：回答「慢在哪」要靠这个（服务端遥测已带上）。
            ms: mode === 'write' && Number.isFinite(perf?.timingsMs?.total) ? perf.timingsMs.total : undefined,
            truncated: mode === 'write' && Number.isFinite(perf?.truncated) ? perf.truncated : 0,
            // 预览时把会改动的页面带上，写之前能确认具体改哪些页。
            pages: mode === 'preview'
              ? [...(plan.create || []), ...(plan.update || [])].map((page) => page.id || page.title).filter(Boolean)
              : undefined,
          });
        } catch (error) {
          rows.push({
            path,
            ok: false,
            error: errorText(error),
            detail: typeof error?.detail === 'string' ? error.detail : typeof error?.stack === 'string' ? error.stack : '',
          });
        }
        renderBatch({ mode, rows: [...rows] });
        if (state.stopRequested) break;
      }
    } finally {
      const wasStopped = state.stopRequested;
      state.batch = null;
      stopBtn.hidden = true;
      state.stopRequested = false;
      setBusy(null);
      progressBox.hidden = true;
      renderBatch({ mode, rows: [...rows] });
      syncResultDock();
      revealResult();
      const failed = rows.filter((row) => !row.ok).length;
      if (wasStopped) {
        notify(`已停止：完成 ${rows.length}/${paths.length} 份；已提交的保留，未开始的不受影响`, 'info');
      } else if (mode === 'write') {
        for (const row of rows) {
          if (!row.ok) continue;
          state.history.unshift({
            path: row.path,
            summary: row.skipped ? '已编译过，跳过' : `新建 ${row.create || 0} 页 / 更新 ${row.update || 0} 页 / 矛盾 ${row.conflicts || 0} 处`,
          });
        }
        renderHistory();
        bus?.emit('request:refresh');
        await loadRaw();
        notify(failed ? `写入完成，${failed} 份失败` : `写入完成：${rows.length} 份`, failed ? 'bad' : 'ok');
      } else {
        notify(`预览完成：${rows.length} 份${failed ? `，${failed} 份失败` : ''}`, failed ? 'bad' : 'ok');
      }
    }
  }

  function showProgressText(text) {
    progressBox.hidden = false;
    syncResultDock();
    progressFill.style.width = '100%';
    progressText.textContent = text;
    progressPage.textContent = '';
  }

  /** 面板滚动容器（.side-body）；把内容滚回顶部，让结果条落在第一屏。 */
  function scrollPanelTop() {
    const scroller = root.closest('.side-body');
    if (scroller) scroller.scrollTop = 0;
  }

  /** 结果条渲染完仍不在可视区时就滚回顶部（sticky 已经贴住顶部的情况不动，别跟用户抢滚动条）。 */
  function revealResult() {
    const scroller = root.closest('.side-body');
    if (!scroller || resultDock.hidden) return;
    const dock = resultDock.getBoundingClientRect();
    const view = scroller.getBoundingClientRect();
    if (dock.top >= view.top && dock.bottom <= view.bottom) return;
    scroller.scrollTop = 0;
  }

  batchAll.addEventListener('click', () => {
    if (state.busy) return;
    const pendingFiles = state.files.filter((file) => !file.ingested);
    const allPendingSelected = pendingFiles.length > 0 && pendingFiles.every((file) => state.picks.has(file.path));
    for (const file of pendingFiles) {
      if (allPendingSelected) state.picks.delete(file.path);
      else state.picks.add(file.path);
    }
    for (const check of rawList.querySelectorAll('.raw-check')) {
      check.checked = state.picks.has(check.dataset.path);
    }
    // 结果条保留最后一次结果（用标题行的「×」手动关掉），避免切换选择后提示凭空消失。
    renderBatchCount();
  });
  batchDelete.addEventListener('click', () => openDeleteDialog());
  batchPreview.addEventListener('click', () => runBatch('preview'));
  batchWrite.addEventListener('click', () => runBatch('write'));
  stopBtn.addEventListener('click', () => {
    if (!state.batch || state.stopRequested) return;
    state.stopRequested = true;
    stopBtn.disabled = true;
    stopBtn.textContent = '正在停止…';
    progressText.textContent = `${state.batch.mode === 'preview' ? '预览' : '写入'}：当前这份完成后停止…`;
    notify('已请求停止：当前这份写完后停止；想立刻停下可刷新网页', 'info');
  });

  // ── 从本机导入 ──
  /** 只收 parse.js 能处理的类型（与服务端白名单一致）；隐藏文件 / 系统文件直接跳过。 */
  const IMPORT_EXTS = new Set(['.md', '.txt', '.csv', '.json', '.log', '.docx', '.xlsx', '.pdf', '.png', '.jpg', '.jpeg', '.webp', '.gif']);

  function extOf(name) {
    const match = /\.[^.\/]+$/.exec(String(name || ''));
    return match ? match[0].toLowerCase() : '';
  }

  /** ArrayBuffer → base64（分块，避免大文件把调用栈打爆）。 */
  function toBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    const chunk = 0x8000;
    let binary = '';
    for (let index = 0; index < bytes.length; index += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(index, index + chunk));
    }
    return btoa(binary);
  }

  function importNotice(text, kind = 'info') {
    importStatus.hidden = text === '';
    importStatus.textContent = text;
    importStatus.dataset.kind = kind;
  }

  /**
   * 把 File 列表复制进 raw/。目录选择时保留子目录（去掉最外层文件夹名）。
   * 每批 8 个文件发一次请求，避免单个请求体过大；同名 / 不支持的类型由服务端与服务端白名单一起挡。
   * @param {FileList|File[]} list
   * @param {{ fromFolder?: boolean }} [options]
   */
  async function importFromDisk(list, { fromFolder = false } = {}) {
    if (state.busy) return { copied: 0, skipped: 0, rejected: [] };
    const all = [...list];
    if (all.length === 0) return { copied: 0, skipped: 0, rejected: [] };
    clearError();

    /** @type {{name:string, dir:string, file:File}[]} */
    const accepted = [];
    const ignored = [];
    for (const file of all) {
      const name = file.name || '';
      if (name.startsWith('.') || name === '') {
        ignored.push({ name, reason: '隐藏文件' });
        continue;
      }
      if (!IMPORT_EXTS.has(extOf(name))) {
        ignored.push({ name, reason: '不支持的类型' });
        continue;
      }
      let dir = '';
      if (fromFolder) {
        const rel = String(file.webkitRelativePath || '');
        const parts = rel.split('/').filter(Boolean);
        // 去掉用户选中的那个文件夹名，其余层级保留：资料/a/b.md → dir=a
        dir = parts.slice(1, -1).join('/');
      }
      accepted.push({ name, dir, file });
    }

    if (accepted.length === 0) {
      importNotice(`没有可导入的文件（${all.length} 个都被跳过：隐藏文件或不支持的扩展名）`, 'bad');
      return { copied: 0, skipped: 0, rejected: ignored };
    }

    importBtn.disabled = true;
    importDirBtn.disabled = true;
    setBusy('import');
    let copied = 0;
    let skipped = 0;
    /** @type {{path:string,reason:string}[]} */
    const rejected = [...ignored.map((item) => ({ path: item.name, reason: item.reason }))];
    const batchSize = 8;
    try {
      for (let start = 0; start < accepted.length; start += batchSize) {
        const batch = accepted.slice(start, start + batchSize);
        importNotice(`正在导入 ${Math.min(start + batch.length, accepted.length)} / ${accepted.length}…`, 'info');
        /** @type {any[]} */
        const files = [];
        for (const item of batch) {
          const buffer = await item.file.arrayBuffer();
          files.push({ name: item.name, dir: item.dir, content: toBase64(buffer) });
        }
        const report = await api.importRaw(files);
        copied += report?.copied?.length ?? 0;
        skipped += report?.skipped?.length ?? 0;
        for (const item of report?.rejected ?? []) rejected.push({ path: item.path, reason: item.reason });
      }
      // 先解除忙状态再刷新列表：loadRaw() 在 busy 时会直接返回（它给「刷新」按钮用）。
      setBusy(null);
      await loadRaw();
      const parts = [`已复制 ${copied} 个文件到 raw/`];
      if (skipped > 0) parts.push(`${skipped} 个同名文件已跳过（不覆盖）`);
      if (rejected.length > 0) parts.push(`${rejected.length} 个文件未能导入`);
      importNotice(parts.join('；') + '。', copied > 0 ? 'ok' : 'warn');
      if (rejected.length > 0) console.info('[wiki-brain] 未能导入的文件：', rejected);
      if (copied > 0) notify(`已复制 ${copied} 个文件到 raw/，可以编译了`, 'ok');
      else if (skipped > 0) notify(`${skipped} 个同名文件已跳过（不覆盖）`, 'warn');
      else notify('没有文件被导入', 'warn');
      return { copied, skipped, rejected };
    } catch (error) {
      importNotice('导入失败：' + errorText(error), 'bad');
      showError(errorText(error), { retryable: error?.retryable === true });
      return { copied, skipped, rejected };
    } finally {
      setBusy(null);
      importBtn.disabled = false;
      importDirBtn.disabled = false;
    }
  }

  importBtn.addEventListener('click', () => fileInput.click());
  importDirBtn.addEventListener('click', () => dirInput.click());
  fileInput.addEventListener('change', async () => {
    const list = fileInput.files ? [...fileInput.files] : [];
    fileInput.value = '';
    if (list.length) await importFromDisk(list);
  });
  dirInput.addEventListener('change', async () => {
    const list = dirInput.files ? [...dirInput.files] : [];
    dirInput.value = '';
    if (list.length) await importFromDisk(list, { fromFolder: true });
  });
  if (api.mode === 'demo') {
    // 演示模式没有服务端：这两个入口直接隐藏，避免点了报错。
    importBtn.hidden = true;
    importDirBtn.hidden = true;
  }

  refreshBtn.addEventListener('click', () => loadRaw());

  // 文档面板被 × / Esc / 切页关掉时，行上的「正在查看」样式跟着清掉。
  // （docview.js 的 close 没有对外事件，这里直接盯它的 hidden/class 变化。）
  const viewerEl = docViewer?.element || null;
  if (viewerEl && typeof MutationObserver === 'function') {
    const observer = new MutationObserver(() => {
      if (!docViewer.isOpen()) syncViewing();
    });
    observer.observe(viewerEl, { attributes: true, attributeFilter: ['hidden', 'class'] });
  }

  // 切到别的页 / 关面板时收起文档内容（main.js 只在回星图时 close，页与页之间要这里收）。
  bus?.on?.('nav', ({ name, open } = {}) => {
    if (!open || name !== 'import') docViewer?.close();
  });

  renderHistory();

  return {
    element: root,
    state,
    open() {
      // 每次打开都重读 raw/（文件可能刚被放进来）。
      return loadRaw();
    },
    reload: loadRaw,
    importFromDisk,
    /** 供外部（e2e / 调试）驱动：打开某份资料的文档内容。 */
    viewFile(path, { force = false } = {}) {
      const file = state.files.find((item) => item.path === path);
      if (!file) return null;
      if (force) docViewer?.close();
      return toggleRawDoc(file);
    },
    get viewing() {
      return state.viewing;
    },
    get files() {
      return state.files;
    },
  };
}
