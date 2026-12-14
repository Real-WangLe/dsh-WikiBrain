// 顶部搜索框：250ms 防抖调 /search，下拉候选（标题 + 类型 + 灯 + 命中小节），
// 回车选中第一个（或当前高亮项），Esc 关闭，空结果给提示。

import { el, debounce, TYPE_LABELS, LAMP_LABELS } from './util.js';

export function createSearchBox({ api, onPick }) {
  const input = document.getElementById('search');
  const panel = document.getElementById('search-hits');
  let hits = [];
  let active = -1;
  let seq = 0;
  let currentQuery = '';

  function setExpanded(expanded) {
    input.setAttribute('aria-expanded', String(expanded));
    if (!expanded) input.removeAttribute('aria-activedescendant');
  }

  function hide() {
    panel.hidden = true;
    setExpanded(false);
    active = -1;
    hits = [];
  }

  function show() {
    panel.hidden = false;
    setExpanded(true);
  }

  function lampDot(lamp) {
    const dot = el('span', `lamp lamp-${lamp === 'green' ? 'green' : lamp === 'red' ? 'red' : 'yellow'}`);
    dot.title = LAMP_LABELS[lamp] || '待复核';
    return dot;
  }

  function snippetNode(hit) {
    const wrapper = el('span', 'hit-snippet');
    const text = hit.snippet || '';
    let index = 0;
    while (index < text.length) {
      const open = text.indexOf('‹', index);
      if (open < 0) {
        wrapper.append(document.createTextNode(text.slice(index)));
        break;
      }
      const close = text.indexOf('›', open + 1);
      if (close < 0) {
        wrapper.append(document.createTextNode(text.slice(index)));
        break;
      }
      if (open > index) wrapper.append(document.createTextNode(text.slice(index, open)));
      wrapper.append(el('mark', null, text.slice(open + 1, close)));
      index = close + 1;
    }
    return wrapper;
  }

  function renderHits() {
    panel.replaceChildren();
    if (!hits.length) {
      const empty = el('div', 'hit-empty', `没有找到「${currentQuery}」相关的页面`);
      empty.setAttribute('role', 'status');
      panel.append(empty);
      return;
    }
    hits.forEach((hit, index) => {
      const row = el('button', 'hit');
      row.type = 'button';
      row.id = 'search-opt-' + index;
      row.dataset.pageId = hit.pageId;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(index === active));
      row.append(lampDot(hit.lamp));
      row.append(el('span', 'hit-title', hit.title));
      row.append(el('span', 'hit-type', TYPE_LABELS[hit.type] || hit.type));
      const section = el('span', 'hit-section');
      const label = hit.anchor ? `§ ${hit.sectionTitle}` : hit.sectionTitle || '标题与描述';
      section.append(document.createTextNode(label));
      row.append(section);
      row.append(snippetNode(hit));
      row.addEventListener('mousemove', () => setActive(index, false));
      row.addEventListener('click', () => pick(index));
      panel.append(row);
    });
  }

  function setActive(index, scroll = true) {
    if (!hits.length) return;
    active = (index + hits.length) % hits.length;
    for (const row of panel.querySelectorAll('.hit')) {
      const isActive = Number(row.id.replace('search-opt-', '')) === active;
      row.setAttribute('aria-selected', String(isActive));
    }
    const row = document.getElementById('search-opt-' + active);
    if (row) {
      input.setAttribute('aria-activedescendant', row.id);
      if (scroll) row.scrollIntoView({ block: 'nearest' });
    }
  }

  function pick(index) {
    const hit = hits[index];
    if (!hit) return;
    hide();
    input.value = '';
    input.blur();
    onPick?.(hit);
  }

  const search = debounce(async (query) => {
    const requestId = ++seq;
    try {
      const response = await api.search(query, { limit: 8 });
      if (requestId !== seq) return;
      if (input.value.trim() !== query) return;
      hits = response.hits || [];
      active = hits.length ? 0 : -1;
      currentQuery = query;
      show();
      renderHits();
      if (hits.length) setActive(0, false);
    } catch (error) {
      if (requestId !== seq) return;
      hits = [];
      active = -1;
      currentQuery = query;
      show();
      panel.replaceChildren(
        el('div', 'hit-empty', error?.name === 'UnauthorizedError' ? '需要先登录 DSH' : '搜索失败：' + (error?.message || '未知错误')),
      );
      if (error?.name === 'UnauthorizedError') window.dispatchEvent(new CustomEvent('wiki-brain:unauthorized'));
    }
  }, 250);

  input.addEventListener('input', () => {
    const query = input.value.trim();
    if (!query) {
      seq += 1;
      hide();
      return;
    }
    currentQuery = query;
    show();
    panel.replaceChildren(el('div', 'hit-loading', '正在检索…'));
    search(query);
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (panel.hidden) return;
      setActive(active < 0 ? 0 : active + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (panel.hidden) return;
      setActive(active < 0 ? hits.length - 1 : active - 1);
    } else if (event.key === 'Enter') {
      if (panel.hidden) return;
      event.preventDefault();
      pick(active >= 0 ? active : 0);
    } else if (event.key === 'Escape') {
      if (panel.hidden) return;
      event.preventDefault();
      hide();
    }
  });

  document.addEventListener('click', (event) => {
    if (!event.target.closest('.hud-search')) hide();
  });

  return {
    hide,
    focus: () => input.focus(),
    get query() {
      return input.value;
    },
    get hits() {
      return hits;
    },
    /** e2e / B2 用：直接触发一次搜索。 */
    searchNow(query) {
      input.value = query;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    },
  };
}
