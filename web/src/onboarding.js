// onboarding.js —— 「开始使用」引导：root 下还没有知识库时（干净安装的第一次打开）显示。
//
// 为什么需要它：插件启动时只扫描 `<root>` 下「含 index.md 的子目录」；一个都没有时
// `/status` 返回 KB_NOT_FOUND，界面原本只会显示红色「知识库载入失败」。干净安装不该像坏了。
//
// 这个页面只做一件事：**新建一个空知识库**，只填一个「知识库名称」——它就是目录名与标题。
// 插件不再内置示例库：装好就是干净的，资料由使用者自己导入（资料面板「从本机导入…」）。
//
// 两个次要动作：
//   - 「重新检测」：你已经手工把库拷进 root（或刚在别的窗口建好）时刷新即可；
//   - 列出 root 里已有的库：只是没被选中时，点一下就切过去。
//
// 成功后统一 `location.reload()`：插件端已经重新装配了知识库，重载页面最省事且不会留脏状态。
import { el } from './util.js';

/** 顶部流程：一行说明知识库怎么用起来（不是步骤条，只是一个方向）。 */
const FLOW = ['创建知识库', '导入资料', '预览写入', 'AI 问答'];

/**
 * @param {{ api: any, onDone?: () => void, demo?: boolean }} deps
 */
export function createOnboarding({ api, onDone = () => {}, demo = false } = {}) {
  const root = el('section', 'onboard');
  root.setAttribute('aria-label', '开始使用');

  const card = el('div', 'onboard-card');

  // ── 顶部：品牌 + 三行说明 ──
  const brand = el('div', 'onboard-brand');
  const mark = el('span', 'onboard-mark');
  mark.innerHTML =
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">' +
    '<circle cx="10" cy="10" r="2.2"/><circle cx="4" cy="5" r="1.3"/><circle cx="16" cy="6" r="1.3"/>' +
    '<circle cx="5" cy="15.5" r="1.3"/><circle cx="15.5" cy="15" r="1.3"/>' +
    '<path d="M5 6l3.6 2.8M15 7l-3.3 2M5.8 14.6l2.6-2.4M14.4 14.2l-2.6-2.2"/></svg>';
  brand.append(mark, el('span', 'onboard-brand-name', '知识星图'));

  const flow = el('ol', 'onboard-flow');
  for (const step of FLOW) flow.append(el('li', null, step));

  card.append(brand, el('h1', 'onboard-title', '创建知识库'), el('p', 'onboard-sub', '资料会自动整理为互链知识页'), flow);

  // ── 新建知识库：只填一个名字 ──
  const form = el('form', 'onboard-form');
  form.id = 'onboard-create';
  // 自己校验并给出中文提示（浏览器原生 required 气泡在弹窗里又小又容易看不见）。
  form.noValidate = true;

  const nameField = field('知识库名称', '例如：通用知识库', true);
  nameField.input.id = 'onboard-name';
  nameField.input.name = 'name';
  nameField.input.required = true;
  nameField.input.maxLength = 60;

  const pathRow = el('div', 'onboard-path');
  pathRow.hidden = true;
  card.append(form);

  const create = el('button', 'btn btn-primary onboard-submit', '创建并开始使用');
  create.type = 'submit';
  const createRow = el('div', 'onboard-submit-row');
  createRow.append(create);

  form.append(nameField.wrap, pathRow, createRow);

  const error = el('p', 'onboard-error');
  error.hidden = true;
  const ok = el('p', 'onboard-ok');
  ok.hidden = true;

  /** 显示「库会建在哪」：写盘前让用户确认一眼。 */
  function updatePath() {
    const name = nameField.input.value.trim();
    if (name === '') {
      pathRow.hidden = true;
      return;
    }
    pathRow.hidden = false;
    pathRow.replaceChildren(
      el('span', 'onboard-path-label', '将创建到'),
      el('code', 'onboard-path-value', `<知识库根目录>/${name}/`),
    );
  }
  nameField.input.addEventListener('input', updatePath);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.hidden = true;
    ok.hidden = true;
    const name = nameField.input.value.trim();
    if (name === '') {
      showError('请填写知识库名称');
      nameField.input.focus();
      return;
    }
    setBusy(true, '正在创建…');
    try {
      // 只填一个「知识库名称」：目录名与标题都由它派生，不再传主题（domains）。
      const result = await api.createKb({ name, title: name });
      ok.hidden = false;
      ok.textContent = `已创建「${result?.name || name}」，正在进入…`;
      onDone(result);
      setTimeout(() => location.reload(), 400);
    } catch (err) {
      showError(err?.message || String(err));
      setBusy(false, '创建并开始使用');
    }
  });

  // ── 次要动作：重新检测 ──
  const actions = el('div', 'onboard-actions');
  const retry = el('button', 'btn', '已经建好了？重新检测');
  retry.type = 'button';
  retry.id = 'onboard-retry';
  retry.addEventListener('click', () => location.reload());
  actions.append(retry);
  card.append(error, ok, actions);

  // ── 现有知识库列表（root 里已经有别的库时提示一下） ──
  const listBox = el('div', 'onboard-list');
  listBox.hidden = true;
  card.append(listBox);

  if (demo) {
    form.hidden = true;
    retry.hidden = true;
    pathRow.hidden = true;
    card.append(el('p', 'muted', '当前是离线演示数据；新建知识库需要在插件的真实页面里操作。'));
  }

  function showError(message) {
    error.hidden = false;
    error.textContent = message;
  }

  function setBusy(busy, label) {
    create.disabled = busy;
    retry.disabled = busy;
    create.textContent = label || '创建并开始使用';
  }

  /** 拉一次 /kb/list：root 里若已有库，说明只是当前没选中。 */
  async function refreshList() {
    try {
      const result = await api.kbList();
      const kbs = Array.isArray(result?.kbs) ? result.kbs : [];
      if (kbs.length === 0) return;
      listBox.hidden = false;
      listBox.replaceChildren(el('p', 'onboard-list-title', `根目录里已有 ${kbs.length} 个知识库：`));
      const ul = el('ul', 'onboard-kbs');
      for (const kb of kbs) {
        const li = el('li');
        const link = el('a', 'onboard-kb', kb.title || kb.name);
        link.href = '?kb=' + encodeURIComponent(kb.name);
        li.append(link, el('span', 'muted', `（${kb.name}）`));
        ul.append(li);
      }
      listBox.append(ul);
    } catch {
      // /kb/list 不可用（老版本后端 / 演示模式）就不显示列表，不影响新建。
    }
  }

  root.append(card);
  refreshList();

  return {
    element: root,
    destroy() {
      root.remove();
    },
  };
}

/** @param {string} label @param {string} placeholder @param {boolean} [required] */
function field(label, placeholder, required = false) {
  const wrap = el('label', 'onboard-field');
  const title = el('span', 'onboard-label', label);
  if (required) title.append(el('span', 'onboard-required', '必填'));
  const input = el('input', 'onboard-input');
  input.type = 'text';
  input.placeholder = placeholder;
  input.autocomplete = 'off';
  wrap.append(title, input);
  return { wrap, input };
}
