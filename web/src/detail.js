// 左侧只读详情抽屉：标题 / 类型 / 信任状态（信号灯）/ 正文 / 出链 / 入链 / 溯源 / frontmatter 关键字段。
// 主题（domain）已退役：头部 chip 是「类型 + 信任状态」，不再拼接领域名。
// 底部 #page-actions 是 B2 的挂载点（每次渲染后会清空并广播 page:rendered）。

import { el, TYPE_LABELS, formatAt, basename, prefersReducedMotion } from './util.js';
import { renderInto } from './markdown.js';

function lampClass(lamp) {
  return lamp === 'green' ? 'lamp-green' : lamp === 'red' ? 'lamp-red' : 'lamp-yellow';
}

function footnoteIdFromConflict(page) {
  return String(page || '').replace(/^\//, '').replace(/\.md$/, '');
}

/**
 * @param {Object} opts
 * @param {{page:(id:string)=>Promise<any>}} opts.api
 * @param {{emit:(event:string, payload?:any)=>void, on:(event:string, fn:Function)=>Function}} opts.bus
 * @param {(id:string)=>void} opts.onNavigate
 * @param {() => void} opts.onClose
 * @param {() => boolean} opts.isKnownPage
 */
export function createDetail({ api, bus, onNavigate, onClose, isKnownPage }) {
  const drawer = document.getElementById('detail-drawer');
  const content = document.getElementById('detail-body');
  const actions = document.getElementById('page-actions');
  const cache = new Map();
  let token = 0;
  let current = null;
  let closeTimer = 0;

  const reduced = prefersReducedMotion();

  function showDrawer() {
    clearTimeout(closeTimer);
    drawer.hidden = false;
    requestAnimationFrame(() => drawer.classList.add('is-open'));
  }

  function hideDrawer() {
    drawer.classList.remove('is-open');
    const finish = () => {
      if (!drawer.classList.contains('is-open')) drawer.hidden = true;
    };
    if (reduced) finish();
    else closeTimer = setTimeout(finish, 190);
  }

  function isOpen() {
    return !drawer.hidden && drawer.classList.contains('is-open');
  }

  function close({ silent = false } = {}) {
    if (!current) return;
    const id = current.id;
    token += 1;
    current = null;
    hideDrawer();
    actions.replaceChildren();
    actions.removeAttribute('data-page-id');
    if (!silent) {
      bus.emit('page:close', { id });
      onClose?.();
    }
  }

  function open(id, { force = false } = {}) {
    if (!id) {
      close();
      return Promise.resolve();
    }
    const requestToken = ++token;
    current = { id, page: null };
    actions.replaceChildren();
    actions.removeAttribute('data-page-id');
    showDrawer();
    content.replaceChildren(el('div', 'drawer-error muted', '载入页面…'));
    drawer.scrollTop = 0;
    bus.emit('page:loading', { id });

    const cached = !force ? cache.get(id) : null;
    const promise = cached ? Promise.resolve(cached) : api.page(id).then((response) => response.page);

    return promise
      .then((page) => {
        if (requestToken !== token) return;
        cache.set(id, page);
        current = { id, page };
        render(page);
        bus.emit('page:rendered', { id, page, actionsEl: actions });
      })
      .catch((error) => {
        if (requestToken !== token) return;
        current = { id, page: null };
        renderError(id, error);
        bus.emit('page:error', { id, error });
      });
  }

  function renderError(id, error) {
    content.replaceChildren();
    const box = el('div', 'drawer-error');
    box.append(el('p', null, error?.name === 'UnauthorizedError' ? '需要先登录 DSH。' : '页面载入失败：' + (error?.message || '未知错误')));
    const retry = el('button', 'btn', '重试');
    retry.type = 'button';
    retry.addEventListener('click', () => open(id, { force: true }));
    box.append(retry);
    const closeBtn = el('button', 'btn', '关闭');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => close());
    box.append(closeBtn);
    content.append(box);
  }

  function render(page) {
    content.replaceChildren();
    const typeLabel = TYPE_LABELS[page.type] || page.type || '页面';
    const lamp = page.trust?.lamp || 'yellow';
    const trustLabel = page.trust?.label || '待复核';

    // ── 顶部：类型 + 信任状态（主题已退役，不再显示领域） ──
    const top = el('div', 'drawer-top');
    top.append(el('span', 'badge', typeLabel));
    const trustChip = el('span', 'trust-chip');
    trustChip.dataset.lamp = lamp;
    const dot = el('span', 'dot');
    dot.style.background = lampColor(lamp);
    trustChip.append(dot, document.createTextNode(trustLabel));
    trustChip.title = page.trust?.reason || trustLabel;
    top.append(trustChip);

    const locate = el('button', 'icon-btn is-quiet', '定位');
    locate.type = 'button';
    locate.dataset.locate = page.id;
    locate.setAttribute('aria-label', '在图中定位这一页');
    top.append(locate);

    const closeBtn = el('button', 'icon-btn', '×');
    closeBtn.type = 'button';
    closeBtn.dataset.closeDetail = 'true';
    closeBtn.setAttribute('aria-label', '关闭详情');
    top.append(closeBtn);
    content.append(top);

    content.append(el('h2', 'drawer-title', page.title));

    const trust = el('div', 'trust');
    trust.append(el('span', `lamp ${lampClass(page.trust?.lamp)}`));
    trust.append(el('span', 'trust-label', trustLabel));
    const hint = el('span', 'trust-hint', page.trust?.reason || '');
    if (page.trust?.reason) hint.title = page.trust.reason;
    trust.append(hint);
    content.append(trust);

    if (page.description) content.append(el('p', 'drawer-summary', page.description));

    if (page.tags?.length) {
      const tags = el('div', 'tags');
      for (const tag of page.tags) tags.append(el('span', 'tag', tag));
      content.append(tags);
    }

    if (page.status && page.status !== 'stable') {
      const notice = el('div', 'conflict-box');
      notice.append(el('span', 'card-kicker', '状态'), el('h4', null, `页面状态：${page.status}`));
      content.append(notice);
    }

    if (page.conflicts?.length) {
      const box = el('section', 'conflict-box');
      box.append(el('span', 'card-kicker', '矛盾'));
      for (const conflict of page.conflicts) {
        box.append(el('h4', null, conflict.topic || '页面间存在矛盾'));
        const claim = el('p');
        claim.append(el('span', 'side', '本页：'), document.createTextNode(conflict.claim || ''));
        const theirs = el('p');
        const otherId = footnoteIdFromConflict(conflict.with);
        theirs.append(el('span', 'side', '对方（'));
        const otherBtn = el('button', 'chip', otherId || '未知页面');
        otherBtn.type = 'button';
        otherBtn.dataset.selectPage = otherId || '';
        theirs.append(otherBtn, document.createTextNode('）：' + (conflict.theirs || '')));
        box.append(claim, theirs);
        if (conflict.detected_at) box.append(el('p', 'side', `检出：${formatAt(conflict.detected_at)}`));
      }
      content.append(box);
    }

    // ── 正文 ──
    const body = el('div', 'md-body');
    const result = renderInto(body, page.body || '', {
      pagePath: page.path,
      footnotes: page.footnotes || {},
      assetUrl: (path) => api.assetUrl(path),
      isKnownPage,
    });
    content.append(body);

    // ── frontmatter 关键字段 ──
    content.append(renderMeta(page));

    // ── 出链 / 入链 ──
    if (page.links?.length) content.append(renderLinks('出链', page.links));
    if (page.backlinks?.length) content.append(renderBacklinks(page.backlinks));

    // ── 溯源 ──
    if (page.sources?.length || Object.keys(page.footnotes || {}).length) {
      content.append(renderSources(page));
    }

    // ── B2 挂载点 ──
    actions.dataset.pageId = page.id;
    actions.dataset.internalLinks = String(result.internalLinks);
  }

  function renderMeta(page) {
    const section = el('section', 'sec');
    section.append(el('h3', null, '元数据'));
    const dl = el('dl', 'meta');
    const row = (label, value, className) => {
      dl.append(el('dt', null, label));
      const dd = el('dd', className || null);
      if (value instanceof Node) dd.append(value);
      else dd.textContent = value;
      dl.append(dd);
    };
    row('状态', page.status || '—');
    row('过期时间', page.staleAfter || '不过期');

    const generated = page.generated || [];
    if (generated.length) {
      const last = generated[generated.length - 1];
      row('生成', `${last.by || '未知'} · ${formatAt(last.at)}`);
    } else {
      row('生成', '—');
    }

    const verified = page.verified || [];
    if (verified.length) {
      const last = verified[verified.length - 1];
      row('复核', `${last.by || '未知'} · ${formatAt(last.at)}${verified.length > 1 ? `（共 ${verified.length} 次）` : ''}`);
    } else {
      row('复核', '未复核');
    }

    const hash = page.hash || {};
    const hashOk = hash.matches !== false;
    const hashText = hashOk ? '与记录一致' : '与记录不符（复核已失效）';
    const hashEl = el('span', null, hashText);
    hashEl.title = `记录：${hash.recorded || '—'}\n实际：${hash.actual || '—'}`;
    row('内容哈希', hashEl, hashOk ? 'is-ok' : 'is-bad');

    row('历史版本', page.historyCount ? `${page.historyCount} 个` : '无');
    row('路径', el('code', null, page.path));
    section.append(dl);
    return section;
  }

  function linkChip(item, { missingLabel = '缺失' } = {}) {
    const known = item.exists !== false && (item.target ?? item.id);
    const chip = el('button', 'chip' + (known ? '' : ' is-missing'));
    chip.type = 'button';
    if (known) {
      chip.dataset.selectPage = item.target || item.id;
      chip.title = item.target || item.id;
    } else {
      chip.disabled = true;
      chip.title = '目标页面不存在';
    }
    chip.append(el('span', 'dot'));
    chip.querySelector('.dot').style.background = item.lamp ? lampColor(item.lamp) : '#8FA3B8';
    chip.append(document.createTextNode(item.text || item.title || item.target || item.id));
    if (!known) chip.append(el('span', 'src-state is-bad', missingLabel));
    return chip;
  }

  function lampColor(lamp) {
    return lamp === 'green' ? 'var(--ok)' : lamp === 'red' ? 'var(--bad)' : 'var(--warn)';
  }

  function renderLinks(title, links) {
    const section = el('section', 'sec');
    section.dataset.section = 'links';
    const heading = el('h3', null, `${title}（${links.length}）`);
    section.append(heading);
    const box = el('div', 'chips');
    for (const link of links) box.append(linkChip(link));
    section.append(box);
    return section;
  }

  function renderBacklinks(backlinks) {
    const section = el('section', 'sec');
    section.dataset.section = 'backlinks';
    section.append(el('h3', null, `入链（${backlinks.length}）`));
    const box = el('div', 'chips');
    for (const item of backlinks) {
      box.append(linkChip({ id: item.id, text: item.title, lamp: item.lamp, exists: true }));
    }
    section.append(box);
    return section;
  }

  function renderSources(page) {
    const section = el('section', 'sec');
    section.dataset.section = 'sources';
    section.append(el('h3', null, `溯源（${page.sources?.length || 0}）`));
    const list = el('ul', 'src-list');
    for (const source of page.sources || []) {
      const item = el('li');
      item.id = 'source-' + source.id;
      item.tabIndex = -1;
      const main = el('div', 'src-main');
      const rawName = source.resource?.startsWith('/raw/') ? basename(source.resource) : null;
      main.append(el('span', 'src-name', rawName || basename(source.resource) || source.id));
      const footnoteText = page.footnotes?.[source.id];
      if (source.title || footnoteText) {
        main.append(el('span', 'src-title', footnoteText || source.title));
      }
      item.append(main);
      item.append(el('span', 'src-state' + (source.exists ? '' : ' is-bad'), source.exists ? '可核对' : '文件缺失'));
      list.append(item);
    }
    if (!page.sources?.length) {
      const li = el('li', 'muted', '这一页没有登记 sources。');
      list.append(li);
    }
    section.append(list);
    return section;
  }

  function focusSource(id) {
    const target = document.getElementById('source-' + id);
    if (!target) return;
    target.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
    target.classList.add('is-target');
    setTimeout(() => target.classList.remove('is-target'), 1400);
    try {
      target.focus({ preventScroll: true });
    } catch {
      /* ignore */
    }
  }

  // 事件委托：正文里的脚注、内部链接、出链/入链 chip、关闭与定位按钮。
  content.addEventListener('click', (event) => {
    const footnote = event.target.closest('a[data-footnote]');
    if (footnote) {
      event.preventDefault();
      focusSource(footnote.dataset.footnote);
      return;
    }
    const internal = event.target.closest('a[data-page-id]');
    if (internal && !internal.classList.contains('link-broken')) {
      event.preventDefault();
      onNavigate?.(internal.dataset.pageId);
      return;
    }
    const anchor = event.target.closest('a[data-anchor]');
    if (anchor) {
      event.preventDefault();
      return;
    }
    const chip = event.target.closest('[data-select-page]');
    if (chip && chip.dataset.selectPage) {
      event.preventDefault();
      onNavigate?.(chip.dataset.selectPage);
      return;
    }
    if (event.target.closest('[data-close-detail]')) {
      close();
      return;
    }
    const locate = event.target.closest('[data-locate]');
    if (locate) {
      bus.emit('page:locate', { id: locate.dataset.locate });
    }
  });

  return {
    open,
    close,
    isOpen,
    current: () => current,
    invalidate(id) {
      if (id) cache.delete(id);
      else cache.clear();
    },
    offsetPx() {
      // 用「最终宽度 + 左边距」算，不用 getBoundingClientRect：
      // 抽屉展开有 .18s 位移过渡，rect 在动画中途会偏 10px，镜头就会跟着抖一下。
      const style = getComputedStyle(drawer);
      const width = drawer.offsetWidth || parseFloat(style.width) || 384;
      const left = parseFloat(style.left) || 16;
      return Math.max(0, (width + left) / 2);
    },
    get element() {
      return drawer;
    },
    get actionsElement() {
      return actions;
    },
  };
}
