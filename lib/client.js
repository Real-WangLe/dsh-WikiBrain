/**
 * client.js — wiki-brain 浏览器半（手写 CJS，零构建）。
 *
 * 载入约定（DSH 0.2.1-rc.5，笔记 3）：
 *   - 宿主 `dsh-client-modules` 扫描 Loader 条目，把 package.json 里
 *     `dsh.client = { platform: 'web' }` + `exports['./client']` 变成一个 `/plugins` 下的
 *     bundle，浏览器通过 `window.__ModuleLoader__.load({ id, factory })` 注册工厂；
 *   - `factory(require)` 返回 `{ apply, inject }`，`apply(ctx)` 是客户端 cordis 插件体；
 *   - 基线模块表里已有 `react` / `react-dom` / `react-dom/client`（笔记 3.4），
 *     所以两个都能直接 `require`，无需 `dsh.client.external` 声明。
 *
 * 本文件只做四件事（设计文档 §4.4）：
 *   1) `sidebar.panellist` 入口（id `wiki-brain`，自绘 SVG 星图图标）
 *   2) 同名 `main` 面板适配器（只做激活：把"导航行被选中"翻译成
 *      "**在新标签页打开** `/wiki-brain/`"，随后立刻 `selectPanel(null)`
 *      把导航高亮退回会话，不在 DSH 里留一个空白面板）
 *   3) 弹窗被拦截时的降级：`shell.overlay` 全屏浮层 `<iframe src="/wiki-brain/">`，
 *      用 `require('react-dom').createPortal` 挂到 `document.body`
 *      —— overlay 层压不过侧栏，portal 出去才拿得到真正的全屏（笔记 3.5）
 *   4) 浮层不画任何按钮：`<iframe>` 里的星图自己在左侧栏底部放「新窗口打开 / 关闭」，
 *      点关闭时 `postMessage({ source: 'wiki-brain', type: 'close' })` 回到这里关浮层
 *
 * 刻意不做：**卸载即关**。DSH 在页面加载后会恢复主会话并 selectPanel(null)，
 * 把 main 适配器卸载掉；若在那里关浮层，刚打开的画布/星图会被后台悄悄关掉
 * （同类插件的实测结论）。
 *
 * 失败策略：任何一步出错都只 console.warn，不抛未捕获异常（否则整个客户端
 * 插件树会挂在这一条上）。
 */
window.__ModuleLoader__.load({
  id: '@dsh-external/wiki-brain',
  factory: (require) => {
    'use strict'

    const React = require('react')
    const h = React.createElement

    /** 面板 id：`sidebar.panellist` 的 id 必须与 `main` 面板的 key 逐字一致。 */
    const PANEL_ID = 'wiki-brain'
    const PLUGIN_ID = '@dsh-external/wiki-brain'
    /** 独立页面的同源地址（静态前缀由 lib/index.js 注册）。 */
    const PAGE_URL = '/wiki-brain/'
    /** 侧栏入口文案（约定 §2：UI 文案用中文）。 */
    const LABEL = '知识星图'

    // ── 极简 store：浮层开关（跨 sidebar / main / overlay 三处共享）──────────
    const state = { open: false }
    const listeners = new Set()

    function subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
    function getOpen() {
      return state.open
    }
    function setOpen(next) {
      const value = next === true
      if (state.open === value) return
      state.open = value
      for (const listener of [...listeners]) {
        try {
          listener()
        } catch (err) {
          console.warn('[wiki-brain] store listener 抛错：' + msg(err))
        }
      }
    }
    function useOpen() {
      // React 18 自带 useSyncExternalStore；拿不到就退化成一次性快照（不联网、不循环）。
      if (typeof React.useSyncExternalStore === 'function') {
        return React.useSyncExternalStore(subscribe, getOpen, getOpen)
      }
      return React.useState(getOpen())[0]
    }

    // ── 客户端 ctx（apply 时填入，供"关闭"回退主面板用）────────────────────
    let pluginCtx = null

    /** 切中央主面板；`null` = 回到会话。panel 未注册时会抛，静默兜住。 */
    function selectPanel(panelId) {
      try {
        const layout = pluginCtx && typeof pluginCtx.get === 'function' ? pluginCtx.get('layout') : null
        if (layout && typeof layout.selectPanel === 'function') {
          layout.selectPanel(panelId)
          return true
        }
      } catch (err) {
        console.warn('[wiki-brain] selectPanel 失败：' + msg(err))
      }
      return false
    }

    // ── react-dom 懒解析：没装/不兼容时浮层退化为就地渲染，而不是整个入口挂掉 ──
    let reactDomCache
    let reactDomTried = false
    function getReactDom() {
      if (reactDomTried) return reactDomCache
      reactDomTried = true
      try {
        reactDomCache = require('react-dom')
      } catch (err) {
        reactDomCache = null
        console.warn('[wiki-brain] require("react-dom") 失败，浮层改为就地渲染：' + msg(err))
      }
      return reactDomCache
    }

    /** 侧栏入口图标：节点 + 连线的星图意象，24×24，跟着 size/active 走。 */
    function EntryGlyph(props) {
      const size = typeof props?.size === 'number' ? props.size : 18
      const active = props?.active === true
      // 颜色继承侧栏文字色（浅色/深色主题都自动跟随），只靠透明度区分选中态。
      const stroke = 'currentColor'
      const opacity = active ? 1 : 0.72
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          xmlns: 'http://www.w3.org/2000/svg',
          'aria-hidden': 'true',
          'data-wiki-brain-glyph': '1',
          style: { opacity },
        },
        [
          h('path', {
            key: 'edges',
            d: 'M12 5.2 5.2 9.4v6.2L12 19.8l6.8-4.2V9.4Z',
            stroke,
            strokeWidth: 1.4,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
          h('path', { key: 'spoke-a', d: 'M12 5.2v14.6', stroke, strokeWidth: 1.1, strokeLinecap: 'round', opacity: 0.65 }),
          h('path', { key: 'spoke-b', d: 'M5.2 9.4 18.8 14.6', stroke, strokeWidth: 1.1, strokeLinecap: 'round', opacity: 0.65 }),
          h('path', { key: 'spoke-c', d: 'M18.8 9.4 5.2 14.6', stroke, strokeWidth: 1.1, strokeLinecap: 'round', opacity: 0.65 }),
          h('circle', { key: 'hub', cx: 12, cy: 12, r: 2.1, fill: 'currentColor' }),
          h('circle', { key: 'n1', cx: 12, cy: 5.2, r: 1.35, fill: 'currentColor' }),
          h('circle', { key: 'n2', cx: 5.2, cy: 9.4, r: 1.2, fill: 'currentColor', opacity: 0.8 }),
          h('circle', { key: 'n3', cx: 18.8, cy: 9.4, r: 1.2, fill: 'currentColor', opacity: 0.8 }),
          h('circle', { key: 'n4', cx: 5.2, cy: 14.6, r: 1.2, fill: 'currentColor', opacity: 0.8 }),
          h('circle', { key: 'n5', cx: 18.8, cy: 14.6, r: 1.2, fill: 'currentColor', opacity: 0.8 }),
          h('circle', { key: 'n6', cx: 12, cy: 19.8, r: 1.35, fill: 'currentColor' }),
        ],
      )
    }

    /** 两次激活去抖窗口：React 18 开发版 StrictMode 会把 effect 跑两遍，别开两个标签页。 */
    const ACTIVATE_DEDUPE_MS = 800
    let lastActivateAt = 0

    /**
     * 尝试在新标签页打开独立页面。
     *
     * 刻意**不**把 `noopener` 写进 features：规范规定带 `noopener` 时
     * `window.open` 一律返回 `null`（Chrome/Safari 都是），那样就再也分不清
     * "被拦截"和"打开成功"，降级路径永远不会触发。改为打开后手动把
     * `win.opener` 置 null——安全效果等价（新页面拿不到 opener），
     * 同时保住"返回 null/抛错 = 被拦截"这个可判定的信号。
     *
     * @returns {boolean} true = 浏览器接受了这次打开
     */
    function openInNewTab() {
      if (typeof window === 'undefined' || typeof window.open !== 'function') return false
      let win
      try {
        win = window.open(PAGE_URL, '_blank')
      } catch (err) {
        console.warn('[wiki-brain] window.open 抛错（多半是弹窗拦截）：' + msg(err))
        return false
      }
      if (!win) return false
      let closed = false
      try {
        closed = win.closed === true
      } catch (err) {
        closed = false
      }
      if (closed) return false
      try {
        win.opener = null
      } catch (err) {
        // 跨源/只读时不必强求：独立页面本身不依赖 opener。
      }
      return true
    }

    /**
     * 入口激活（`main` 面板被选中）。先试新标签页，被拦截才回退页内浮层。
     * 只 console.warn，绝不弹错误 UI；任何异常都吞掉，别把客户端插件树带下去。
     */
    function activate() {
      const now = Date.now()
      if (now - lastActivateAt < ACTIVATE_DEDUPE_MS) {
        // 同一轮激活的重复调用（React StrictMode 会把 effect 跑两遍、用户快速连点）：
        // 不再开第二个标签页，但导航高亮仍退回会话——绝不留一个空白面板。
        selectPanel(null)
        return
      }
      lastActivateAt = now
      if (openInNewTab()) {
        // 正常路径：不留浮层；导航高亮退回会话，别停在空白面板上。
        setOpen(false)
        selectPanel(null)
        return
      }
      console.warn('[wiki-brain] 新标签页打开被拦截，回退为页内浮层')
      setOpen(true)
    }

    /**
     * `main` 面板适配器：契约要求 panellist 的 id 有同名 main 面板
     * （`ctx.layout.selectPanel` 对未注册的 id 直接抛错，笔记 3.3），
     * 但星图不在 DSH 的中央面板里渲染，所以这里只做"激活 → 开新标签页
     * （或被拦截时开浮层）"，自身渲染 null。
     *
     * 时机：这里是激活 effect，React 在处理点击这类离散事件时会同步 flush，
     * 浏览器的 transient activation（Chrome 约 5s）还没过期，所以 `window.open`
     * 不会被误判成"非用户手势弹窗"。
     */
    function EntryActivation() {
      React.useEffect(() => {
        try {
          activate()
        } catch (err) {
          console.warn('[wiki-brain] 入口激活失败：' + msg(err))
        }
      }, [])
      return null
    }

    /** 关闭浮层：关自己 + 把导航行高亮退回会话面板。 */
    function closeOverlay() {
      setOpen(false)
      selectPanel(null)
    }

    /** 浮层本体。`shell.overlay` 的槽位项在浮层关着时渲染 null。 */
    function OverlayShell() {
      const open = useOpen()
      if (!open) return null

      const node = h(
        'div',
        {
          'data-wiki-brain-overlay': '1',
          style: {
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            display: 'flex',
            flexDirection: 'column',
            background: '#0b0c0f',
            pointerEvents: 'auto',
          },
        },
        [
          // 用 iframe 而不是把星图塞进浮层：前端是独立应用（零构建、可单开），
          // iframe 让它与 DSH 外壳完全解耦，也天然隔离样式。
          h('iframe', {
            key: 'frame',
            src: PAGE_URL,
            title: LABEL,
            'data-wiki-brain-frame': '1',
            style: { flex: 1, width: '100%', border: '0', display: 'block', background: '#0b0c0f' },
          }),
        ],
      )

      const reactDom = getReactDom()
      const body = typeof document !== 'undefined' ? document.body : null
      if (reactDom && typeof reactDom.createPortal === 'function' && body) {
        try {
          return reactDom.createPortal(node, body)
        } catch (err) {
          console.warn('[wiki-brain] createPortal 失败，改为就地渲染：' + msg(err))
        }
      }
      // 退化路径：就地渲染在 shell.overlay 层里（仍可用，只是压不过侧栏）。
      return node
    }

    /**
     * 客户端插件体。
     * @param {any} ctx 客户端 cordis 上下文
     */
    function apply(ctx) {
      pluginCtx = ctx
      try {
        // 侧栏入口：id 即导航行、`main` 面板 key、无障碍名字的来源。
        ctx.effect(
          () =>
            ctx.slots.inject('sidebar.panellist', () =>
              ctx.slots.register(
                {
                  name: 'sidebar.panellist',
                  id: PANEL_ID,
                  order: 30,
                  label: () => LABEL,
                },
                EntryGlyph,
              ),
            ),
          PLUGIN_ID + ': sidebar entry',
        )

        // 同名 main 面板：只做激活适配器（激活即开新标签页；被拦截才开浮层）。
        ctx.effect(
          () =>
            ctx.slots.inject('main', () =>
              ctx.slots.register(
                {
                  name: 'main',
                  key: PANEL_ID,
                },
                EntryActivation,
              ),
            ),
          PLUGIN_ID + ': main panel adapter',
        )

        // iframe 里点「关闭」→ 到这里关浮层（按钮由星图前端渲染在左侧栏底部）。
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          ctx.effect(() => {
            const onMessage = (event) => {
              const data = event && event.data
              if (!data || typeof data !== 'object') return
              if (data.source !== 'wiki-brain' || data.type !== 'close') return
              closeOverlay()
            }
            window.addEventListener('message', onMessage)
            return () => window.removeEventListener('message', onMessage)
          }, PLUGIN_ID + ': close bridge')
        }

        // 降级用全屏浮层（列表槽，additive）：正常路径开新标签页，只有弹窗被
        // 拦截时才会用到它；注册常驻，`open` 关着时渲染 null。
        ctx.effect(
          () =>
            ctx.slots.inject('shell.overlay', () =>
              ctx.slots.register(
                {
                  name: 'shell.overlay',
                  id: PANEL_ID,
                  order: 100,
                  label: () => LABEL,
                },
                OverlayShell,
              ),
            ),
          PLUGIN_ID + ': overlay',
        )
      } catch (err) {
        // 槽位注册失败只降级，不抛（否则整个客户端插件树挂在这一条上）。
        console.warn('[wiki-brain] 槽位注册失败：' + msg(err))
      }
    }

    /** 取错误的可读消息。 */
    function msg(err) {
      return String(err && err.message ? err.message : err)
    }

    // `inject` 只声明 slots：layout 用 ctx.get('layout') 读，缺了只影响"关闭后回会话"。
    return { apply, inject: ['slots'] }
  },
})
