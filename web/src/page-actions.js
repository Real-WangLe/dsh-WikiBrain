// 详情抽屉底部的页面操作（B2a）：标记已复核 / 退役 / 删除 / 历史与回滚。
//
// 挂载点由 B1 提供：`#page-actions`（每次详情渲染会清空，并通过
// `bus.emit('page:rendered', { id, page, actionsEl })` 通知）。
// 写操作完成后广播 `bus.emit('request:refresh')`，由 main.js 做轻量刷新；
// 删除额外广播 `page:deleted`（节点已消失，需要关掉详情）。
//
// 错误统一用底部 toast 显示 `error.message`（401 交给壳的整页引导）。

import { el, formatBytes, prefersReducedMotion } from './util.js';
import { diffLines, renderDiff, formatVersionAt, stripFrontmatter } from './history-diff.js';

const REVIEWER_KEY = 'wiki-brain:reviewer';

function readReviewer() {
  try {
    return localStorage.getItem(REVIEWER_KEY) || '';
  } catch {
    return '';
  }
}

function writeReviewer(name) {
  try {
    localStorage.setItem(REVIEWER_KEY, name);
  } catch {
    /* 隐私模式下 localStorage 不可写，忽略即可 */
  }
}

function errorText(error) {
  if (error?.name === 'UnauthorizedError') return '登录状态已失效，请刷新页面';
  return error?.message || '操作失败';
}

function isHumanVerified(page) {
  return (page?.verified || []).some((item) => String(item?.by || '').startsWith('human:'));
}

function lastHumanReviewer(page) {
  const list = (page?.verified || []).filter((item) => String(item?.by || '').startsWith('human:'));
  return list.length ? String(list[list.length - 1].by) : '';
}

/**
 * @param {Object} opts
 * @param {any} opts.api
 * @param {any} opts.bus
 * @param {(text:string, kind?:string)=>void} [opts.notify]
 */
export function createPageActions({ api, bus, notify = () => {} }) {
  const root = document.getElementById('page-actions');
  let currentPage = null;
  let panelEl = null;
  let historyEl = null;
  let diffEl = null;
  let busy = false;
  let historyPageId = null;

  function actionsRoot() {
    return root;
  }

  function closePanel() {
    panelEl?.remove();
    panelEl = null;
  }

  function closeHistory() {
    historyEl?.remove();
    historyEl = null;
    diffEl = null;
    historyPageId = null;
  }

  function setBusy(next) {
    busy = Boolean(next);
    actionsRoot().setAttribute('aria-busy', String(busy));
    for (const button of actionsRoot().querySelectorAll('button')) button.disabled = busy || button.dataset.locked === 'true';
  }

  // ───────────────────────── 按钮 ─────────────────────────

  function actionButton(label, act, { ariaLabel = label, primary = false, danger = false, disabled = false, locked = false } = {}) {
    const button = el('button', `btn page-action${primary ? ' btn-primary' : ''}${danger ? ' btn-danger' : ''}`, label);
    button.type = 'button';
    button.dataset.act = act;
    button.dataset.locked = String(locked);
    button.disabled = Boolean(disabled) || busy;
    button.setAttribute('aria-label', ariaLabel);
    return button;
  }

  function render() {
    const page = currentPage;
    const rootEl = actionsRoot();
    rootEl.replaceChildren();
    if (!page) return;

    const verified = isHumanVerified(page);
    const deprecated = page.status === 'deprecated';

    // 复核：已复核 / 已退役时禁用，并把原因写进按钮文字。
    let verify;
    if (verified) {
      verify = actionButton(`已复核（${lastHumanReviewer(page)}）`, 'verify', {
        ariaLabel: '这一页已由人工复核，无需再次复核',
        disabled: true,
        locked: true,
      });
    } else if (deprecated) {
      verify = actionButton('已退役', 'verify', {
        ariaLabel: '页面已退役，不能复核',
        disabled: true,
        locked: true,
      });
    } else {
      verify = actionButton('标记已复核', 'verify', {
        ariaLabel: '标记这一页已由人工复核',
        primary: true,
      });
      verify.addEventListener('click', () => onVerify());
    }

    const remove = actionButton('删除', 'delete', {
      ariaLabel: '删除这一页（移入回收站）',
      danger: true,
    });
    remove.addEventListener('click', () => openDeletePanel());

    const history = actionButton('历史', 'history', {
      ariaLabel: `查看这一页的历史版本与差异（${page.historyCount || 0} 个版本）`,
    });
    history.addEventListener('click', () => openHistory());

    rootEl.append(verify);
    if (!deprecated) {
      // 已退役的页不再给「退役」按钮，避免和禁用的「已退役」重复。
      const retire = actionButton('退役', 'retire', {
        ariaLabel: '退役这一页（保留文件，标记为已废弃）',
      });
      retire.addEventListener('click', () => openRetirePanel());
      rootEl.append(retire);
    }
    rootEl.append(remove, history);
  }

  // ───────────────────────── 内联面板 ─────────────────────────

  function openPanel({ title, description, fields = [], confirmText = '确认', kind = 'confirm', danger = false, onConfirm }) {
    closePanel();
    const panel = el('form', 'action-panel' + (danger ? ' is-danger' : ''));
    panel.setAttribute('aria-label', title);
    panel.append(el('div', 'action-title', title));
    if (description) panel.append(el('p', 'action-desc', description));

    const inputs = {};
    for (const field of fields) {
      const label = el('label', 'action-field');
      label.append(el('span', null, field.label));
      const input = el('input');
      input.type = 'text';
      input.name = field.name;
      input.dataset.field = field.name;
      input.placeholder = field.placeholder || '';
      input.value = field.value || '';
      input.autocomplete = 'off';
      input.setAttribute('aria-label', field.label);
      label.append(input);
      panel.append(label);
      inputs[field.name] = input;
    }

    const buttons = el('div', 'action-buttons');
    const confirm = el('button', `btn ${danger ? 'btn-danger' : 'btn-primary'}`, confirmText);
    confirm.type = 'submit';
    confirm.dataset.confirm = kind;
    confirm.setAttribute('aria-label', `${confirmText}：${title}`);
    const cancel = el('button', 'btn', '取消');
    cancel.type = 'button';
    cancel.setAttribute('aria-label', `取消：${title}`);
    cancel.addEventListener('click', closePanel);
    buttons.append(confirm, cancel);
    panel.append(buttons);

    panel.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (busy) return;
      const values = Object.fromEntries(Object.entries(inputs).map(([key, node]) => [key, node.value]));
      const keepOpen = await onConfirm(values);
      if (keepOpen !== false) closePanel();
    });

    actionsRoot().append(panel);
    panelEl = panel;
    const first = Object.values(inputs)[0];
    first?.focus();
  }

  // ───────────────────────── 复核 ─────────────────────────

  async function onVerify() {
    if (!currentPage || busy) return;
    const stored = readReviewer();
    if (stored) {
      await doVerify(stored);
      return;
    }
    openPanel({
      title: '标记已复核',
      description: '复核人姓名会记进页面的 verified，并保存在这台浏览器里，之后直接复用。',
      fields: [{ name: 'reviewer', label: '复核人', placeholder: '例如 张三' }],
      confirmText: '确认复核',
      kind: 'verify',
      onConfirm: async (values) => {
        const name = String(values.reviewer || '').trim();
        if (!name) {
          notify('复核人姓名不能为空', 'bad');
          return false;
        }
        if (name.includes(':')) {
          notify('复核人姓名不能包含冒号', 'bad');
          return false;
        }
        return doVerify(name);
      },
    });
  }

  async function doVerify(name) {
    if (!currentPage) return false;
    const id = currentPage.id;
    setBusy(true);
    try {
      await api.verify(id, name);
      writeReviewer(name);
      notify('已复核', 'ok');
      bus.emit('request:refresh', { id, reason: 'verify' });
      return true;
    } catch (error) {
      notify(errorText(error), 'bad');
      return false;
    } finally {
      setBusy(false);
    }
  }

  // ───────────────────────── 退役 ─────────────────────────

  function openRetirePanel() {
    if (!currentPage) return;
    openPanel({
      title: '退役这一页',
      description: '文件会保留、链接仍可访问，只在图上标灰并从复核清单里移出。',
      fields: [
        {
          name: 'supersededBy',
          label: '取代它的页面 ID（可留空）',
          placeholder: '例如 concept/trn-lock',
        },
      ],
      confirmText: '确认退役',
      kind: 'retire',
      onConfirm: async (values) => {
        const supersededBy = String(values.supersededBy || '').trim();
        return doRetire(supersededBy || undefined);
      },
    });
  }

  async function doRetire(supersededBy) {
    if (!currentPage) return false;
    const id = currentPage.id;
    setBusy(true);
    try {
      await api.retire(id, supersededBy);
      notify('已退役', 'ok');
      bus.emit('request:refresh', { id, reason: 'retire' });
      return true;
    } catch (error) {
      notify(errorText(error), 'bad');
      return false;
    } finally {
      setBusy(false);
    }
  }

  // ───────────────────────── 删除 ─────────────────────────

  function openDeletePanel() {
    if (!currentPage) return;
    openPanel({
      title: '删除这一页？',
      description: '页面会被移入 .wiki-brain/trash/，指向它的链接变成死链；之后可以从回收站恢复。',
      confirmText: '确认删除',
      danger: true,
      kind: 'delete',
      onConfirm: async () => doDelete(),
    });
  }

  async function doDelete() {
    if (!currentPage) return false;
    const id = currentPage.id;
    setBusy(true);
    try {
      await api.remove(id);
      notify('已移入回收站', 'ok');
      closeHistory();
      bus.emit('page:deleted', { id });
      return true;
    } catch (error) {
      notify(errorText(error), 'bad');
      return false;
    } finally {
      setBusy(false);
    }
  }

  // ───────────────────────── 历史与回滚 ─────────────────────────

  function historyMount() {
    return document.getElementById('detail-body');
  }

  async function openHistory() {
    if (!currentPage || busy) return;
    const id = currentPage.id;
    if (historyEl && historyPageId === id) {
      // 再点一次收起，避免面板叠两层。
      closeHistory();
      return;
    }
    let response;
    try {
      response = await api.pageHistory(id);
    } catch (error) {
      notify(errorText(error), 'bad');
      return;
    }
    renderHistory(id, response.versions || []);
  }

  function renderHistory(id, versions) {
    closeHistory();
    const mount = historyMount();
    if (!mount) return;

    const panel = el('section', 'history-panel sec');
    panel.dataset.historyFor = id;
    const head = el('div', 'history-head');
    head.append(el('h3', null, `历史版本（${versions.length}）`));
    const close = el('button', 'icon-btn', '×');
    close.type = 'button';
    close.setAttribute('aria-label', '关闭历史版本面板');
    close.addEventListener('click', closeHistory);
    head.append(close);
    panel.append(head);

    if (!versions.length) {
      panel.append(el('p', 'muted', '这一页还没有历史版本。'));
    } else {
      panel.append(el('p', 'history-hint muted', '选一个版本查看与当前正文的差异；回滚会把整份文件（含当时的复核记录）写回。'));
      const list = el('div', 'history-versions');
      for (const version of versions) {
        const button = el('button', 'history-version' + (version.current ? ' is-current' : ''));
        button.type = 'button';
        button.dataset.at = version.at;
        button.setAttribute('aria-label', `查看 ${formatVersionAt(version.at)} 的版本`);
        button.append(el('span', 'version-at', formatVersionAt(version.at)));
        if (version.size) button.append(el('span', 'version-size', formatBytes(version.size)));
        if (version.current) button.append(el('span', 'version-current', '当前'));
        button.addEventListener('click', () => selectVersion(version, button));
        list.append(button);
      }
      panel.append(list);
    }

    const diff = el('div', 'history-diff');
    panel.append(diff);

    mount.append(panel);
    historyEl = panel;
    diffEl = diff;
    historyPageId = id;
    panel.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }

  async function selectVersion(version, button) {
    if (!historyEl || !currentPage) return;
    for (const item of historyEl.querySelectorAll('.history-version')) {
      item.classList.toggle('is-active', item === button);
    }
    const target = diffEl;
    if (!target) return;
    target.replaceChildren(el('p', 'muted', '正在载入这个版本…'));
    try {
      const response = await api.pageHistory(currentPage.id, version.at);
      const raw = stripFrontmatter(String(response?.raw || ''));
      const rows = diffLines(String(currentPage.body || ''), raw);
      renderDiff(target, rows, {
        fromLabel: '当前正文',
        toLabel: formatVersionAt(version.at),
        onRollback: version.current ? null : () => confirmRollback(version),
      });
    } catch (error) {
      target.replaceChildren(el('p', 'muted', errorText(error)));
    }
    target.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }

  function confirmRollback(version) {
    if (!diffEl) return;
    const footer = el('div', 'diff-actions is-confirm');
    footer.append(el('span', 'confirm-text', '回滚会用这个版本整份覆盖当前页面，包括当时的复核记录。确定回滚？'));
    const yes = el('button', 'btn btn-danger', '确认回滚');
    yes.type = 'button';
    yes.dataset.confirm = 'rollback';
    yes.setAttribute('aria-label', `确认回滚到 ${formatVersionAt(version.at)}`);
    yes.addEventListener('click', () => doRollback(version));
    const no = el('button', 'btn', '取消');
    no.type = 'button';
    no.addEventListener('click', () => footer.remove());
    footer.append(yes, no);
    diffEl.append(footer);
    yes.focus();
  }

  async function doRollback(version) {
    if (!currentPage) return;
    const id = currentPage.id;
    setBusy(true);
    try {
      await api.rollback(id, version.at);
      notify('已回滚到该版本', 'ok');
      closeHistory();
      bus.emit('request:refresh', { id, reason: 'rollback' });
    } catch (error) {
      notify(errorText(error), 'bad');
    } finally {
      setBusy(false);
    }
  }

  // ───────────────────────── 订阅 ─────────────────────────

  bus.on('page:rendered', ({ page }) => {
    currentPage = page || null;
    closePanel();
    closeHistory();
    render();
  });

  bus.on('page:close', () => {
    currentPage = null;
    closePanel();
    closeHistory();
    actionsRoot().replaceChildren();
    actionsRoot().removeAttribute('aria-busy');
  });

  return {
    get page() {
      return currentPage;
    },
    render,
    openHistory,
  };
}
