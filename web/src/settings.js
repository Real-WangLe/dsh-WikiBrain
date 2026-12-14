// 设置面板（B2b）。挂载点：`#settings-mount`（左侧「设置」）。
//
// 约定 §6：
//   - 知识库：`/status` 的 `kbList` → 一行一个；点一行切换（整页重载），末行是「新建知识库」
//     （`POST /kb/create`，成功后切到新库）；每行右侧「删除」→ 对话框要求手打库名 →
//     `POST /kb/delete`（**物理删除整个目录，不可恢复**）。
//   - 模型：`GET /models` 列出宿主配置的所有渠道/模型；选中即 `POST /model` 写进当前知识库的
//     `.wiki-brain/model.json`（不动 DSH 的会话默认模型），也可以一键「恢复跟随 DSH 默认」。
//   - 图谱布局：类型吸附系数滑杆（0–4，步长 0.5）——松手即 `POST /settings { cohesion }`，
//     服务端跑一次全量重排，然后刷新图谱；每库持久化（重启后仍生效）。`?demo=1` 就地重排 + localStorage。
//   - 运行信息：模型、watcher 模式、队列状态、规模（含超限提示）、版本；「自检」调 `GET /diagnostics`。
//   - 索引维护：`POST /reindex { layout: 'incremental' | 'full' }`，完成后 `bus.emit('request:refresh')`。
//   - 回收站：`GET /trash` 列出被删除的页面，`POST /page/restore { id, at }` 恢复；409 时提示目标已存在。
//   - `?demo=1` 用 demo-data.js 的假数据，不发请求。
//
// `GET /trash` 没有封装在 `web/src/api.js`（该文件不在本批写作用域），这里按契约直接 fetch。

import settingsCss from '../styles-settings.css';
import { el } from './util.js';
import { formatVersionAt } from './history-diff.js';
import { demoTrash } from './demo-data.js';

const API_BASE = '/api/wiki-brain';

/** 类型吸附系数的范围/默认值（与后端 `COHESION_*`、滑杆 min/max/step 对齐）。 */
const COHESION_DEFAULT = 1.5;
const COHESION_MIN = 0;
const COHESION_MAX = 4;
const COHESION_STEP = 0.5;

const SETTINGS_STYLE_ID = 'wiki-brain-styles-settings';

/**
 * `styles-settings.css` 由本模块自带（`main.js` 只注入它自己 import 的那几份样式，
 * 本批不允许改 main.js），所以这里自己往 `<head>` 塞一份，且只塞一次。
 */
function injectSettingsStyles() {
  if (typeof document === 'undefined' || document.getElementById(SETTINGS_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = SETTINGS_STYLE_ID;
  style.textContent = settingsCss;
  document.head.append(style);
}

/** 0–4 归一；非法（空 / 非数字）→ null。 */
function normalizeCohesion(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.min(COHESION_MAX, Math.max(COHESION_MIN, n));
}

/** 显示用：1.5 / 3 / 0（不留 `.0`）。 */
function formatCohesion(value) {
  const n = Math.round(Number(value) * 2) / 2;
  if (!Number.isFinite(n)) return String(COHESION_DEFAULT);
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

/** `formatVersionAt` 能解析时的输出形状（本地时区）。 */
const FORMATTED_AT = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

const WATCHER_LABELS = {
  ok: '正常（fs.watch）',
  polling: '轮询降级（最多延迟数秒）',
  degraded: '轮询降级（最多延迟数秒）',
  off: '已关闭',
};

export function createSettingsPanel({ api, bus, demo = false, getStatus = () => null, notify = () => {} }) {
  injectSettingsStyles();
  const mount = document.getElementById('settings-mount');
  const base = api.base || API_BASE;
  const state = {
    trash: [],
    diagnostics: null,
    busy: null,
    trashError: null,
    indexStatus: '',
    /** 正在输入的新知识库（null = 表单收起）。 */
    newKb: null,
    newKbError: null,
    /** 待确认删除的知识库（null = 对话框关着）。 */
    del: null,
    /** `/kb/list` 的最新结果（删除后要立刻反映，不能等 `/status` 轮询）。 */
    kbList: null,
    /** `/models` 的结果与正在选择的模型。 */
    models: null,
    modelsError: null,
    modelBusy: false,
    /** 记忆轮数 + 类型吸附系数（GET /settings）。 */
    chat: null,
    chatError: null,
    /** 当前生效的类型吸附系数（null = 还没读到）。 */
    cohesion: null,
    cohesionBusy: false,
    cohesionError: '',
    cohesionStatus: '',
  };
  const root = el('div', 'panel panel-settings');
  if (!mount) return { open() {}, element: root, state };

  async function getJson(path) {
    let res;
    try {
      res = await fetch(base + path, { credentials: 'same-origin', headers: { accept: 'application/json' } });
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
    if (!res.ok || payload?.ok === false) {
      const error = new Error(payload?.error?.message || `请求失败（HTTP ${res.status}）`);
      error.code = payload?.error?.code || 'API_ERROR';
      error.status = res.status;
      throw error;
    }
    return payload || {};
  }

  // ───────────────────────── DOM 骨架 ─────────────────────────

  const kbBlock = el('section', 'settings-block');
  kbBlock.dataset.block = 'kb';
  kbBlock.append(el('h4', null, '知识库'));
  const kbList = el('div', 'kb-list');
  const newKbBtn = el('button', 'kb-new', '＋ 新建知识库');
  newKbBtn.type = 'button';
  newKbBtn.dataset.act = 'new-kb';
  newKbBtn.addEventListener('click', () => {
    state.newKb = state.newKb ? null : { name: '' };
    state.newKbError = null;
    renderKb();
  });
  const newKbBox = el('div', 'kb-new-form');
  newKbBox.hidden = true;
  kbBlock.append(kbList, newKbBtn, newKbBox);

  const runBlock = el('section', 'settings-block');
  runBlock.dataset.block = 'run';
  runBlock.append(el('h4', null, '运行信息'));
  const runMeta = el('dl', 'meta settings-meta');
  const runRows = {};
  for (const [key, label] of [
    ['model', '模型'],
    ['watcher', '目录监听'],
    ['queue', '写入队列'],
    ['scale', '规模'],
    ['version', '版本'],
  ]) {
    const dt = el('dt', null, label);
    const dd = el('dd');
    dd.dataset.info = key;
    runMeta.append(dt, dd);
    runRows[key] = dd;
  }
  const diagnoseBtn = el('button', 'btn btn-sm', '自检');
  diagnoseBtn.type = 'button';
  diagnoseBtn.dataset.act = 'diagnose';
  diagnoseBtn.setAttribute('aria-label', '获取版本、路由列表与最近一次错误');
  const diagnoseBox = el('div', 'diagnostics');
  diagnoseBox.hidden = true;
  runBlock.append(runMeta, diagnoseBtn, diagnoseBox);

  const modelBlock = el('section', 'settings-block');
  modelBlock.dataset.block = 'model';
  modelBlock.append(el('h4', null, '模型'));
  const modelHint = el(
    'p',
    'muted settings-hint',
    '只影响本知识库的问答与编译。默认跟随 DSH 当前会话的模型。',
  );
  const modelRow = el('div', 'settings-row');
  const modelSelect = el('select', 'settings-select');
  modelSelect.id = 'settings-model-select';
  modelSelect.setAttribute('aria-label', '选择本知识库使用的模型');
  const modelFollow = el('button', 'btn btn-sm', '跟随 DSH 默认');
  modelFollow.type = 'button';
  modelFollow.dataset.act = 'model-follow';
  modelRow.append(modelSelect, modelFollow);
  const modelStatus = el('p', 'muted settings-hint', '');
  modelBlock.append(modelHint, modelRow, modelStatus);

  const chatBlock = el('section', 'settings-block');
  chatBlock.dataset.block = 'chat';
  chatBlock.append(el('h4', null, '对话记忆'));
  chatBlock.append(
    el('p', 'muted settings-hint', '每次提问会把最近几轮问答一起发给模型，追问才接得上；轮数越多越吃上下文。'),
  );
  const chatRow = el('div', 'settings-row');
  const chatSelect = el('select', 'settings-select');
  chatSelect.id = 'settings-history-rounds';
  chatSelect.setAttribute('aria-label', '选择对话记忆轮数');
  for (const rounds of [8, 12, 16, 24, 32, 48, 64]) {
    chatSelect.append(new Option(`${rounds} 轮`, String(rounds)));
  }
  const chatStatus = el('p', 'muted settings-hint', '');
  chatRow.append(chatSelect);
  chatBlock.append(chatRow, chatStatus);

  // ── 图谱布局：类型吸附系数（0 = 完全按链接；越大同类型越抱团） ──
  const layoutBlock = el('section', 'settings-block');
  layoutBlock.dataset.block = 'layout';
  layoutBlock.id = 'settings-layout';
  layoutBlock.append(el('h4', null, '图谱布局'));
  const cohesionRow = el('div', 'settings-row settings-cohesion-row');
  const cohesionLabel = el('label', 'settings-field-label settings-cohesion-label', '类型吸附系数');
  cohesionLabel.htmlFor = 'settings-cohesion';
  const cohesionInput = el('input', 'settings-range');
  cohesionInput.type = 'range';
  cohesionInput.id = 'settings-cohesion';
  cohesionInput.dataset.act = 'cohesion';
  cohesionInput.min = String(COHESION_MIN);
  cohesionInput.max = String(COHESION_MAX);
  cohesionInput.step = String(COHESION_STEP);
  cohesionInput.value = String(COHESION_DEFAULT);
  cohesionInput.setAttribute('aria-label', '类型吸附系数（0–4）');
  cohesionInput.setAttribute('aria-describedby', 'settings-cohesion-hint');
  const cohesionValue = el('span', 'settings-cohesion-value', formatCohesion(COHESION_DEFAULT));
  cohesionValue.id = 'settings-cohesion-value';
  cohesionValue.dataset.act = 'cohesion-value';
  cohesionRow.append(cohesionLabel, cohesionInput, cohesionValue);
  const cohesionHint = el(
    'p',
    'muted settings-hint settings-cohesion-hint',
    '0 = 完全按链接；数值越大，同类型页面越抱团（0–4）',
  );
  cohesionHint.id = 'settings-cohesion-hint';
  cohesionHint.dataset.act = 'cohesion-hint';
  const cohesionStatus = el('p', 'settings-cohesion-status muted', '');
  cohesionStatus.dataset.act = 'cohesion-status';
  layoutBlock.append(cohesionRow, cohesionHint, cohesionStatus);

  const indexBlock = el('section', 'settings-block');
  indexBlock.dataset.block = 'index';
  indexBlock.append(el('h4', null, '索引维护'));
  indexBlock.append(
    el('p', 'muted settings-hint', '页面加完后重建图谱与检索；「全量重排」会重新计算所有节点坐标。'),
  );
  const indexActions = el('div', 'settings-actions');
  const reindexInc = el('button', 'btn btn-sm', '增量重建');
  reindexInc.type = 'button';
  reindexInc.dataset.act = 'reindex-incremental';
  reindexInc.setAttribute('aria-label', '增量重建索引，保留已有节点坐标');
  const reindexFull = el('button', 'btn btn-sm', '全量重排');
  reindexFull.type = 'button';
  reindexFull.dataset.act = 'reindex-full';
  reindexFull.setAttribute('aria-label', '全量重排索引与节点坐标');
  indexActions.append(reindexInc, reindexFull);
  const indexStatus = el('p', 'settings-status muted', '');
  indexBlock.append(indexActions, indexStatus);

  const trashBlock = el('section', 'settings-block');
  trashBlock.dataset.block = 'trash';
  trashBlock.append(el('h4', null, '回收站'));
  const trashHint = el('p', 'muted settings-hint', '删除的页面进这里；恢复后回到星图与检索。');
  const trashList = el('ul', 'trash-list');
  const trashEmpty = el('p', 'muted settings-empty', '回收站是空的。');
  trashEmpty.hidden = true;
  const trashError = el('p', 'panel-error', '');
  trashError.hidden = true;
  trashBlock.append(trashHint, trashList, trashEmpty, trashError);

  root.append(kbBlock, modelBlock, chatBlock, layoutBlock, runBlock, indexBlock, trashBlock);
  mount.replaceChildren(root);

  // ── 删除确认对话框：**物理删除**，必须手打库名（与后端 `confirm === name` 同一个边界） ──
  const delDialog = el('dialog', 'kb-del-dialog');
  const delForm = el('div', 'kb-del-form');
  const delTitle = el('h3', 'kb-del-title', '删除知识库');
  delTitle.id = 'kb-del-title';
  delDialog.setAttribute('aria-labelledby', delTitle.id);
  const delLead = el('p', 'kb-del-lead');
  const delWarn = el('p', 'kb-del-warn', '会物理删除整个目录，包括 raw/ 与页面，无法恢复。');
  const delField = el('label', 'settings-field');
  const delLabel = el('span', 'settings-field-label', '输入库名以确认');
  const delInput = el('input', 'settings-input kb-del-input');
  delInput.type = 'text';
  delInput.autocomplete = 'off';
  delInput.spellcheck = false;
  delField.append(delLabel, delInput);
  const delError = el('p', 'panel-error kb-del-error', '');
  delError.hidden = true;
  const delActions = el('div', 'settings-actions kb-del-actions');
  const delCancel = el('button', 'btn btn-sm', '取消');
  delCancel.type = 'button';
  delCancel.dataset.act = 'cancel-delete-kb';
  const delOk = el('button', 'btn btn-sm btn-danger kb-del-confirm', '确认删除');
  delOk.type = 'button';
  delOk.dataset.act = 'confirm-delete-kb';
  delOk.disabled = true;
  delActions.append(delCancel, delOk);
  delForm.append(delTitle, delLead, delWarn, delField, delError, delActions);
  delDialog.append(delForm);
  document.body.append(delDialog);

  delInput.addEventListener('input', () => {
    const pending = state.del;
    if (!pending) return;
    pending.typed = delInput.value;
    syncDelConfirm();
  });
  delCancel.addEventListener('click', () => closeDelDialog());
  delOk.addEventListener('click', () => confirmDeleteKb());
  delDialog.addEventListener('close', () => {
    state.del = null;
  });
  // 点遮罩（dialog 自身而非内容）也算取消。
  delDialog.addEventListener('click', (event) => {
    if (event.target === delDialog) closeDelDialog();
  });

  // ───────────────────────── 渲染 ─────────────────────────

  function setBusy(next) {
    state.busy = next;
    root.setAttribute('aria-busy', String(Boolean(next)));
    for (const button of root.querySelectorAll('button')) button.disabled = Boolean(next);
  }

  /** 知识库清单：优先用 `/kb/list` 的最新结果（删完要立刻消失），否则退回 `/status`。 */
  function kbItems() {
    if (Array.isArray(state.kbList)) return state.kbList;
    const status = getStatus() || {};
    if (Array.isArray(status.kbList) && status.kbList.length) return status.kbList;
    return status.kb ? [status.kb] : [];
  }

  function renderKb() {
    const status = getStatus() || {};
    const current = status.kb?.name || '';
    const list = kbItems();
    kbList.replaceChildren();

    if (!list.length) {
      kbList.append(el('p', 'muted', '还没有知识库。先新建一个。'));
    }
    for (const item of list) {
      const active = item.name === current;
      // 行 = 切换按钮 + 删除按钮（按钮不能嵌按钮，所以外面套一层 div）。
      const row = el('div', 'kb-row');
      row.dataset.kb = item.name;
      const itemBtn = el('button', 'kb-item');
      itemBtn.type = 'button';
      itemBtn.dataset.kb = item.name;
      itemBtn.classList.toggle('is-active', active);
      itemBtn.setAttribute('aria-pressed', String(active));
      itemBtn.setAttribute(
        'aria-label',
        active ? `当前知识库：${item.title || item.name}` : `切换到知识库 ${item.title || item.name}`,
      );
      itemBtn.append(el('span', 'kb-dot'));
      const main = el('span', 'kb-item-main');
      main.append(el('span', 'kb-title', item.title || item.name));
      if (item.name && item.name !== (item.title || item.name)) main.append(el('span', 'kb-name', item.name));
      itemBtn.append(main);
      if (active) itemBtn.append(el('span', 'kb-current', '当前'));
      itemBtn.addEventListener('click', () => switchKb(item.name, current));
      row.append(itemBtn);
      if (item.name) {
        const delBtn = el('button', 'kb-del', '删除');
        delBtn.type = 'button';
        delBtn.dataset.act = 'delete-kb';
        delBtn.dataset.kb = item.name;
        delBtn.setAttribute('aria-label', `删除知识库 ${item.title || item.name}（物理删除整个目录，不可恢复）`);
        delBtn.addEventListener('click', () => openDeleteDialog(item));
        row.append(delBtn);
      }
      kbList.append(row);
    }
    renderNewKbForm();
  }

  /** 「新建知识库」内联表单：只填「知识库名称」（目录名与标题都用它）。 */
  function renderNewKbForm() {
    const form = state.newKb;
    newKbBtn.textContent = form ? '取消新建' : '＋ 新建知识库';
    newKbBox.hidden = !form;
    newKbBox.replaceChildren();
    if (!form) return;

    const wrap = el('label', 'settings-field');
    const title = el('span', 'settings-field-label', '知识库名称');
    title.append(el('span', 'settings-required', '必填'));
    const input = el('input', 'settings-input');
    input.type = 'text';
    input.dataset.act = 'new-kb-name';
    input.value = form.name || '';
    input.placeholder = '例如：通用知识库';
    input.autocomplete = 'off';
    input.maxLength = 60;
    input.addEventListener('input', () => {
      form.name = input.value;
    });
    wrap.append(title, input);

    const error = el('p', 'panel-error', '');
    error.hidden = !state.newKbError;
    error.textContent = state.newKbError || '';

    const create = el('button', 'btn btn-primary btn-sm', '创建并切换');
    create.type = 'button';
    create.dataset.act = 'create-kb';
    create.addEventListener('click', createKb);

    // 按钮靠右（与其它区块的「动作在右」一致）。
    const actions = el('div', 'settings-actions settings-actions-end');
    actions.append(create);

    newKbBox.append(wrap, error, actions);
  }

  /** 新建知识库 → 切过去。 */
  async function createKb() {
    const form = state.newKb;
    if (!form || state.busy) return;
    const name = String(form.name || '').trim();
    if (name === '') {
      state.newKbError = '请填写知识库名称';
      renderNewKbForm();
      return;
    }
    state.newKbError = null;
    setBusy('create-kb');
    try {
      // 只填一个「知识库名称」：目录名与标题都由它派生，不再传主题（domains）。
      const created = await api.createKb({ name, title: name });
      state.newKb = null;
      notify(`已创建「${created?.name || name}」，正在切换…`, 'ok');
      const params = new URLSearchParams();
      if (demo) params.set('demo', '1');
      params.set('kb', created?.name || name);
      location.search = '?' + params.toString();
    } catch (error) {
      state.newKbError = error?.message || '新建知识库失败';
      renderNewKbForm();
    } finally {
      setBusy(null);
    }
  }

  /** 打开删除确认对话框；必须先手打库名才能点「确认删除」。 */
  function openDeleteDialog(item) {
    state.del = { name: String(item.name || ''), typed: '', error: null, busy: false };
    delLead.replaceChildren('即将删除知识库 ', el('code', 'kb-del-name', state.del.name), '。');
    delInput.value = '';
    delInput.placeholder = state.del.name;
    delInput.disabled = false;
    delInput.removeAttribute('aria-invalid');
    delError.hidden = true;
    delError.textContent = '';
    delCancel.disabled = false;
    delOk.textContent = '确认删除';
    delOk.disabled = true;
    if (typeof delDialog.showModal === 'function') {
      if (!delDialog.open) delDialog.showModal();
    } else {
      delDialog.setAttribute('open', '');
    }
    delInput.focus();
  }

  function syncDelConfirm() {
    const pending = state.del;
    if (!pending) return;
    delOk.disabled = pending.busy || pending.typed !== pending.name;
  }

  function closeDelDialog() {
    state.del = null;
    if (delDialog.open && typeof delDialog.close === 'function') delDialog.close();
    else delDialog.removeAttribute('open');
  }

  async function confirmDeleteKb() {
    const pending = state.del;
    if (!pending || pending.busy) return;
    // 前端这一道只是防误点；真正的边界在后端 deleteKnowledgeBase（严格相等）。
    if (pending.typed !== pending.name) {
      pending.error = '输入的库名与要删除的知识库不一致';
      delError.hidden = false;
      delError.textContent = pending.error;
      return;
    }
    pending.busy = true;
    pending.error = null;
    delError.hidden = true;
    delOk.disabled = true;
    delOk.textContent = '正在删除…';
    delInput.disabled = true;
    delCancel.disabled = true;
    const { name } = pending;
    const current = getStatus()?.kb?.name || '';
    try {
      await api.deleteKb({ name, confirm: pending.typed });
    } catch (error) {
      pending.busy = false;
      pending.error = error?.message || '删除知识库失败';
      delError.hidden = false;
      delError.textContent = pending.error;
      delOk.textContent = '确认删除';
      delInput.disabled = false;
      delCancel.disabled = false;
      syncDelConfirm();
      notify(pending.error, 'bad');
      return;
    }
    closeDelDialog();
    notify(`已删除知识库「${name}」`, 'ok');
    // 先把已删的那条本地剔掉（`/kb/list` 万一失败也不至于还把删除的库列出来），再拉一次真的清单。
    state.kbList = kbItems().filter((item) => item.name !== name);
    await loadKbList();
    if (name !== current) return; // 删的不是当前库：列表已刷新，留在设置页
    const rest = kbItems().filter((item) => item.name !== name);
    if (rest.length > 0) {
      notify(`已切到「${rest[0].title || rest[0].name}」`, 'info');
      switchKb(rest[0].name, name);
      return;
    }
    // 一个库都不剩：回引导页（不带 kb 参数重载，main.js 会显示「创建知识库」）。
    const params = new URLSearchParams();
    if (demo) params.set('demo', '1');
    const query = params.toString();
    location.href = location.pathname + (query ? '?' + query : '');
  }

  /** 重新拉一次 `/kb/list`（失败就保留 `/status` 的清单，不影响其它块）。 */
  async function loadKbList() {
    try {
      const payload = await api.kbList();
      if (Array.isArray(payload?.kbs)) state.kbList = payload.kbs;
    } catch {
      // 老版本后端 / 演示模式 / 未登录：退回 `/status` 里的 kbList。
    }
    renderKb();
  }

  /** 把 `/models` 的结果铺进下拉框：只有一组模型时也照样显示「渠道 / 模型」。 */
  function renderModel() {
    const data = state.models;
    modelStatus.classList.toggle('is-warn', Boolean(state.modelsError));
    modelStatus.textContent = state.modelsError || '';
    modelSelect.replaceChildren();
    if (!data) {
      modelSelect.append(new Option('正在读取模型…', ''));
      modelSelect.disabled = true;
      modelFollow.disabled = true;
      return;
    }
    const current = data.current || null;
    const providers = Array.isArray(data.providers) ? data.providers : [];
    /** @type {string|null} */
    let selectedValue = null;
    for (const provider of providers) {
      const group = document.createElement('optgroup');
      group.label = provider.name || provider.id;
      for (const model of provider.models || []) {
        const value = `${provider.id}\u0000${model.id}`;
        // 下拉里只显示名字；完整 id 放 title，想确认具体路由时悬停即可。
        const label = model.name || model.id;
        const option = new Option(label, value);
        option.title = `${provider.id} / ${model.id}`;
        group.append(option);
        if (current && current.provider === provider.id && current.model === model.id) selectedValue = value;
      }
      if (group.children.length) modelSelect.append(group);
    }
    // 当前模型可能来自「不提供模型目录」的渠道（adapter 没实现 listModels）：
    // 补一条占位选项，否则下拉框显示的是空白，看起来像坏掉了。
    if (!selectedValue && current) {
      const value = `${current.provider}\u0000${current.model}`;
      const group = document.createElement('optgroup');
      group.label = '当前使用';
      const currentOption = new Option(current.model, value);
      currentOption.title = `${current.provider} / ${current.model}`;
      group.append(currentOption);
      modelSelect.prepend(group);
      selectedValue = value;
    }
    if (!modelSelect.options.length) {
      modelSelect.append(new Option('宿主没有可选的模型', ''));
      modelSelect.disabled = true;
      modelFollow.disabled = true;
      modelStatus.textContent = '没有可选的模型：先在 DSH 里配好模型渠道。';
      return;
    }
    modelSelect.disabled = state.modelBusy;
    modelFollow.disabled = state.modelBusy;
    const fromKb = current?.source === 'kb';
    modelFollow.hidden = !fromKb;
    if (fromKb) {
      modelSelect.value = selectedValue || '';
      modelStatus.textContent = '本知识库已指定模型；「跟随 DSH 默认」可撤销。';
    } else {
      modelSelect.value = selectedValue || '';
      modelStatus.textContent = current
        ? `当前跟随 DSH 默认：${current.provider} / ${current.model}`
        : '当前没有可用模型（DSH 未配置）。';
    }
  }

  /** 读一次 /models；失败就把错误显示在块里，不影响其它块。 */
  async function loadModels() {
    state.modelsError = null;
    try {
      state.models = await api.models();
    } catch (error) {
      state.models = null;
      state.modelsError = '读取模型列表失败：' + (error?.message || '未知错误');
    }
    renderModel();
  }

  /** 选中某个模型 / 恢复跟随默认。 */
  async function saveModel(value) {
    if (state.modelBusy) return;
    state.modelBusy = true;
    state.modelsError = null;
    try {
      if (value === '') {
        await api.setModel({ reset: true });
        notify('已恢复跟随 DSH 默认模型', 'ok');
      } else {
        const [provider, model] = String(value).split('\u0000');
        await api.setModel({ provider, model });
        notify(`本知识库改用 ${provider} / ${model}`, 'ok');
      }
      await loadModels();
      bus?.emit('request:refresh');
    } catch (error) {
      state.modelsError = error?.message || '保存模型选择失败';
      notify(state.modelsError, 'bad');
      renderModel();
    } finally {
      state.modelBusy = false;
    }
  }

  modelSelect.addEventListener('change', () => saveModel(modelSelect.value));
  modelFollow.addEventListener('click', () => saveModel(''));

  /** 对话记忆轮数：读取与展示。 */
  function renderChat() {
    const chat = state.chat;
    chatStatus.classList.toggle('is-warn', Boolean(state.chatError));
    chatStatus.textContent = state.chatError || '';
    if (!chat) {
      chatSelect.disabled = true;
      return;
    }
    chatSelect.disabled = false;
    chatSelect.value = String(chat.historyRounds || 16);
    // `range` 现在归类型吸附系数；记忆轮数用 `historyRange`（老后端只有 `range` 时退回 8–64）。
    const min = chat.historyRange?.min ?? 8;
    const max = chat.historyRange?.max ?? 64;
    chatStatus.textContent = `当前：每次带最近 ${chat.historyRounds || 16} 轮问答（可设 ${min}–${max} 轮）`;
  }

  async function loadChat() {
    state.chatError = null;
    try {
      const payload = await api.settings();
      state.chat = payload;
      const next = normalizeCohesion(payload?.cohesion);
      state.cohesion = next === null ? COHESION_DEFAULT : next;
    } catch (error) {
      state.chat = null;
      state.chatError = '读取对话偏好失败：' + (error?.message || '未知错误');
    }
    renderChat();
    renderLayout();
  }

  async function saveChat(rounds) {
    if (state.busy) return;
    setBusy('chat');
    try {
      const saved = await api.saveSettings({ historyRounds: Number(rounds) });
      state.chat = { ...(state.chat || {}), historyRounds: saved?.historyRounds ?? Number(rounds) };
      notify(`对话记忆改为最近 ${state.chat.historyRounds} 轮`, 'ok');
      renderChat();
    } catch (error) {
      state.chatError = error?.message || '保存失败';
      notify(state.chatError, 'bad');
      renderChat();
    } finally {
      setBusy(null);
    }
  }

  chatSelect.addEventListener('change', () => saveChat(chatSelect.value));

  // ───────────────────────── 图谱布局：类型吸附系数 ─────────────────────────

  /** 铺当前系数（含滑杆回滚）：拖动中不重绘，只有「读回 / 保存完 / 失败」才走这里。 */
  function renderLayout() {
    const value = state.cohesion ?? COHESION_DEFAULT;
    cohesionInput.value = String(value);
    cohesionValue.textContent = formatCohesion(value);
    // 已选段的高亮（WebKit 用渐变轨道，需要知道比例）。
    const ratio = ((Number(value) - COHESION_MIN) / (COHESION_MAX - COHESION_MIN)) * 100;
    cohesionInput.style.setProperty('--cohesion-fill', `${Math.max(0, Math.min(100, ratio))}%`);
    cohesionInput.disabled = Boolean(state.cohesionBusy);
    const hasError = state.cohesionError !== '';
    cohesionStatus.classList.toggle('is-warn', hasError);
    cohesionStatus.textContent = hasError ? state.cohesionError : state.cohesionStatus;
    cohesionStatus.dataset.state = hasError ? 'error' : state.cohesionBusy ? 'busy' : 'idle';
  }

  /** 等一次 `graph:ready`（图谱刷新完成）；超时 / 没有 bus 就返回 false，不阻塞 UI。 */
  function waitForGraphReady(timeoutMs = 20000) {
    if (!bus || typeof bus.on !== 'function') return Promise.resolve(false);
    return new Promise((resolve) => {
      let unsubscribe = null;
      const timer = setTimeout(() => {
        if (typeof unsubscribe === 'function') unsubscribe();
        resolve(false);
      }, timeoutMs);
      unsubscribe = bus.on('graph:ready', () => {
        clearTimeout(timer);
        if (typeof unsubscribe === 'function') unsubscribe();
        resolve(true);
      });
    });
  }

  /**
   * 松手即生效：`POST /settings { cohesion }` → 服务端存偏好 + 全量重排 → 刷新图谱。
   * 拖动过程只改数字与滑杆位置（不发请求）。失败就地红字并把滑杆滚回服务端值。
   */
  async function saveCohesion(rawValue) {
    if (state.cohesionBusy) return;
    const next = normalizeCohesion(rawValue);
    if (next === null) {
      state.cohesionError = `吸附系数必须是 ${COHESION_MIN}–${COHESION_MAX} 之间的数字`;
      renderLayout();
      return;
    }
    const previous = state.cohesion;
    if (previous !== null && next === previous) {
      // 拖回原值：没有变化就不打扰服务端（也顺手清掉上一次的错误）。
      state.cohesionError = '';
      state.cohesionStatus = '';
      renderLayout();
      return;
    }
    state.cohesionBusy = true;
    state.cohesionError = '';
    state.cohesionStatus = '正在按新系数重排…';
    renderLayout();
    notify('吸附系数已更新，正在重排…', 'info');
    try {
      const done = waitForGraphReady();
      const saved = await api.saveSettings({ cohesion: next });
      const applied = normalizeCohesion(saved?.cohesion);
      state.cohesion = applied === null ? next : applied;
      bus?.emit?.('request:refresh');
      const refreshed = await done;
      const pages = Number(saved?.pages) || 0;
      const edges = Number(saved?.edges) || 0;
      const label = formatCohesion(state.cohesion);
      state.cohesionStatus = refreshed
        ? `已按 ${label} 重排${pages ? `：${pages} 页 / ${edges} 条连线` : ''}`
        : `已保存 ${label}，图谱稍后自动刷新`;
      notify(refreshed ? '图谱已按新系数重排' : `吸附系数已保存为 ${label}，图谱稍后刷新`, refreshed ? 'ok' : 'info');
    } catch (error) {
      state.cohesion = previous;
      state.cohesionStatus = '';
      state.cohesionError =
        '保存失败：' +
        (error?.message || '未知错误') +
        `（已恢复为 ${formatCohesion(previous ?? COHESION_DEFAULT)}）`;
      notify(state.cohesionError, 'bad');
    } finally {
      state.cohesionBusy = false;
      renderLayout();
    }
  }

  // 拖动中：只更新数字（不发请求，也不整体重绘，避免滑杆被 render 打断）。
  cohesionInput.addEventListener('input', () => {
    const next = normalizeCohesion(cohesionInput.value);
    if (next !== null) {
      cohesionValue.textContent = formatCohesion(next);
      const ratio = ((next - COHESION_MIN) / (COHESION_MAX - COHESION_MIN)) * 100;
      cohesionInput.style.setProperty('--cohesion-fill', `${Math.max(0, Math.min(100, ratio))}%`);
    }
    if (state.cohesionError !== '') {
      state.cohesionError = '';
      cohesionStatus.classList.remove('is-warn');
      cohesionStatus.textContent = '';
      cohesionStatus.dataset.state = 'idle';
    }
  });
  // 松手（鼠标抬起 / 键盘调整）就保存。
  cohesionInput.addEventListener('change', () => saveCohesion(cohesionInput.value));

  function renderRun() {
    const status = getStatus() || {};
    const model = status.model;
    runRows.model.textContent = model ? `${model.provider || '—'} / ${model.model || '—'}` : '未配置（只读）';
    const mode = status.watcher?.mode || '—';
    runRows.watcher.textContent = WATCHER_LABELS[mode] || mode;
    const queue = status.queue || {};
    runRows.queue.textContent = queue.busy
      ? `忙 · 待处理 ${queue.pending ?? 0}${queue.running ? ' · ' + queue.running : ''}`
      : `空闲 · 待处理 ${queue.pending ?? 0}`;
    const scale = status.scale || {};
    runRows.scale.textContent = `${scale.pages ?? 0} 页 / 上限 ${scale.limit ?? '—'}${scale.warning ? ' · 已超过建议上限，星图与检索会变慢' : ''}`;
    runRows.scale.classList.toggle('is-warn', Boolean(scale.warning));
    runRows.version.textContent = state.diagnostics?.version || '—（点「自检」获取）';
  }

  function renderDiagnostics() {
    const info = state.diagnostics;
    diagnoseBox.hidden = !info;
    if (!info) return;
    diagnoseBox.replaceChildren();
    const head = el('div', 'diagnostics-head');
    head.append(el('strong', null, `版本 ${info.version || '—'}`));
    head.append(el('span', 'muted', `${(info.routes || []).length} 条路由`));
    diagnoseBox.append(head);
    if (info.kb) {
      diagnoseBox.append(el('p', 'muted', `知识库：${info.kb.name}（${info.kb.exists ? '存在' : '不存在'}） ${info.kb.root || ''}`));
    }
    const routes = el('ul', 'route-list');
    for (const route of info.routes || []) routes.append(el('li', null, route));
    diagnoseBox.append(routes);
    diagnoseBox.append(el('p', info.lastError ? 'settings-error' : 'muted', `最近错误：${info.lastError || '无'}`));
  }

  function renderTrash() {
    trashList.replaceChildren();
    trashEmpty.hidden = state.trash.length !== 0;
    trashError.hidden = !state.trashError;
    trashError.textContent = state.trashError || '';
    for (const item of state.trash) {
      const row = el('li', 'trash-item');
      row.dataset.id = item.id;
      const main = el('div', 'trash-main');
      main.append(el('span', 'trash-id', item.id));
      // 回收站时间戳可能是紧凑格式 `YYYYMMDDTHHmmssSSSZ`（约定 §5.5）：统一显示成
      // `YYYY-MM-DD HH:mm:ss`；解析不了就原样显示，并把原始值放进 title。
      const atText = formatVersionAt(item.at);
      const atEl = el('span', 'trash-at muted', '删除于 ' + atText);
      const rawAt = String(item.at || '');
      if (!FORMATTED_AT.test(atText) && rawAt !== '') atEl.title = rawAt;
      main.append(atEl);
      const restore = el('button', 'btn btn-sm', '恢复');
      restore.type = 'button';
      restore.dataset.act = 'restore';
      restore.setAttribute('aria-label', `恢复页面 ${item.id}`);
      restore.addEventListener('click', () => restorePage(item));
      row.append(main, restore);
      trashList.append(row);
    }
  }

  function render() {
    renderKb();
    renderModel();
    renderChat();
    renderLayout();
    renderRun();
    renderDiagnostics();
    renderTrash();
    indexStatus.textContent = state.indexStatus;
  }

  // ───────────────────────── 动作 ─────────────────────────

  function switchKb(name, current) {
    if (!name) return;
    if (name === current) {
      notify('已经是当前知识库', 'info');
      return;
    }
    const params = new URLSearchParams();
    if (demo) params.set('demo', '1');
    params.set('kb', name);
    location.search = '?' + params.toString();
  }

  async function loadTrash() {
    state.trashError = null;
    try {
      const payload = demo ? demoTrash(api._db) : await getJson('/trash');
      state.trash = Array.isArray(payload.items) ? payload.items : [];
    } catch (error) {
      state.trash = [];
      state.trashError = error?.message || '读取回收站失败';
      notify(state.trashError, 'bad');
    }
    renderTrash();
  }

  async function restorePage(item) {
    if (state.busy) return;
    setBusy('restore');
    state.trashError = null;
    try {
      await api.restore(item.id, item.at);
      notify('已恢复 ' + item.id, 'ok');
      await loadTrash();
      bus?.emit('request:refresh');
    } catch (error) {
      const message = error?.message || '恢复失败';
      state.trashError = error?.status === 409 ? '目标位置已存在同名页面，未能恢复：' + message : message;
      notify(state.trashError, 'bad');
      renderTrash();
    } finally {
      setBusy(null);
    }
  }

  async function reindex(layout) {
    if (state.busy) return;
    setBusy('reindex');
    state.indexStatus = layout === 'full' ? '正在全量重排…' : '正在增量重建…';
    indexStatus.textContent = state.indexStatus;
    try {
      const result = await api.reindex(layout);
      state.indexStatus = `${layout === 'full' ? '全量重排' : '增量重建'}完成：${result.pages ?? '—'} 页 / ${result.edges ?? '—'} 条连线`;
      notify(state.indexStatus, 'ok');
      bus?.emit('request:refresh');
    } catch (error) {
      state.indexStatus = (layout === 'full' ? '全量重排' : '增量重建') + '失败：' + (error?.message || '未知错误');
      notify(state.indexStatus, 'bad');
    } finally {
      setBusy(null);
      indexStatus.textContent = state.indexStatus;
    }
  }

  async function diagnose() {
    if (state.busy) return;
    setBusy('diagnose');
    try {
      state.diagnostics = await api.diagnostics();
      renderRun();
      renderDiagnostics();
      notify('自检完成，版本 ' + (state.diagnostics?.version || '未知'), 'ok');
    } catch (error) {
      notify(error?.message || '自检失败', 'bad');
    } finally {
      setBusy(null);
    }
  }

  reindexInc.addEventListener('click', () => reindex('incremental'));
  reindexFull.addEventListener('click', () => reindex('full'));
  diagnoseBtn.addEventListener('click', () => diagnose());

  // 图刷新（导入 / 恢复 / 重建）后，规模与队列可能变了：跟着更新运行信息。
  bus?.on('graph:ready', () => {
    if (root.isConnected) renderRun();
  });

  return {
    element: root,
    state,
    open() {
      render();
      loadModels();
      loadChat();
      loadKbList();
      return loadTrash();
    },
    reloadTrash: loadTrash,
    reloadKbs: loadKbList,
    reindex,
    diagnose,
    /** 打开删除确认对话框（e2e / 调试用；正常走行内「删除」按钮）。 */
    openDeleteDialog,
    get trash() {
      return state.trash;
    },
    get diagnostics() {
      return state.diagnostics;
    },
  };
}
