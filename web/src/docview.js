// docview.js —— 资料 / 待确认共用的「文档内容」面板。
//
// 位置：紧贴左侧栏面板右边、盖在星图上的那块区域（见 index.html 的 #doc-viewer）。
// 语义：点一份文档 → 打开；再点同一份 → 关闭；点另一份 → 直接换成那一份（同时只开一个）。
//
// 用法（资料 / 待确认面板）：
//   docViewer.toggle({ id, title, meta, markdown, pagePath })
//   docViewer.toggle({ id, title, meta, html })      // 已经渲染好的 HTML 字符串
//   docViewer.toggle({ id, title, meta, text })      // 纯文本（日志 / csv 之类），等宽显示
//   docViewer.close()
//
// 面板关闭 / 切库时由 main.js 调 close()。

import { el } from './util.js';
import { renderMarkdown } from './markdown.js';

/**
 * @param {{ mount: HTMLElement, onClose?: () => void }} options
 */
export function createDocViewer({ mount, onClose } = {}) {
  /** @type {{ id: string } | null} */
  let current = null;
  let closeHandler = typeof onClose === 'function' ? onClose : null;

  const head = el('header', 'docview-head');
  const headMain = el('div', 'docview-head-main');
  const titleEl = el('div', 'docview-title');
  const metaEl = el('div', 'docview-meta');
  headMain.append(titleEl, metaEl);
  const closeBtn = el('button', 'icon-btn docview-close', '×');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', '关闭文档内容');
  closeBtn.title = '关闭（Esc）';
  closeBtn.addEventListener('click', () => close());
  head.append(headMain, closeBtn);

  const body = el('div', 'docview-body');
  mount.replaceChildren(head, body);
  mount.hidden = true;
  mount.setAttribute('role', 'region');
  mount.setAttribute('tabindex', '-1');

  function isOpen() {
    return !mount.hidden && Boolean(current);
  }

  function close({ silent = false } = {}) {
    if (!isOpen()) return;
    mount.hidden = true;
    mount.classList.remove('is-open');
    body.replaceChildren();
    const was = current;
    current = null;
    if (!silent && closeHandler) closeHandler(was);
  }

  function paint({ id, title, meta, markdown, html, text, pagePath, loading, error }) {
    titleEl.textContent = title || id || '';
    metaEl.textContent = meta || '';
    metaEl.hidden = !meta;
    body.replaceChildren();
    body.scrollTop = 0;
    if (error) {
      body.append(el('p', 'docview-error', error));
      return;
    }
    if (loading) {
      body.append(el('p', 'docview-loading muted', '正在读取…'));
      return;
    }
    if (typeof html === 'string' && html !== '') {
      const wrap = el('div', 'docview-markdown');
      wrap.innerHTML = html;
      body.append(wrap);
      return;
    }
    if (typeof markdown === 'string' && markdown !== '') {
      const wrap = el('div', 'docview-markdown');
      const { fragment } = renderMarkdown(markdown, { pagePath: pagePath || '' });
      wrap.append(fragment);
      body.append(wrap);
      return;
    }
    if (typeof text === 'string' && text !== '') {
      const pre = el('pre', 'docview-text');
      pre.textContent = text;
      body.append(pre);
      return;
    }
    body.append(el('p', 'docview-empty muted', '这份文档没有可预览的文本内容。'));
  }

  /**
   * 打开 / 切换一份文档。
   * @param {{ id: string, title?: string, meta?: string, markdown?: string, html?: string, text?: string, pagePath?: string, loading?: boolean, error?: string }} payload
   */
  function toggle(payload) {
    if (!payload || !payload.id) return;
    if (isOpen() && current.id === payload.id && !payload.force) {
      close();
      return;
    }
    current = { id: payload.id };
    mount.hidden = false;
    // 下一帧加 .is-open 让过渡生效（display 切换那一帧不做 transition）。
    requestAnimationFrame(() => mount.classList.add('is-open'));
    paint(payload);
  }

  /** 内容异步就绪后原地更新（只有还是同一份文档时才更新）。 */
  function update(payload) {
    if (!payload || !payload.id || !isOpen() || current.id !== payload.id) return;
    paint(payload);
  }

  /** Esc 关闭：焦点在面板里才处理，避免抢星图的键。 */
  mount.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen() && mount.contains(document.activeElement)) close();
  });

  return {
    open: toggle,
    toggle,
    update,
    close,
    isOpen,
    current: () => current,
    setOnClose(handler) {
      closeHandler = typeof handler === 'function' ? handler : null;
    },
    get element() {
      return mount;
    },
  };
}
