/**
 * client.test.js —— 浏览器半（lib/client.js）的无浏览器测试。
 *
 * 手段：用 node:vm 造一个假的全局环境（window.__ModuleLoader__ / document / console），
 * 执行 lib/client.js，取到它注册的工厂，再用假 React / 假 ctx 驱动 apply()。
 * 这样不需要浏览器、不需要 esbuild，也能断言"注册了哪些槽位"。
 *
 * 覆盖：
 *   1. 语法检查（等价 `node --check lib/client.js`）
 *   2. __ModuleLoader__.load 的 id 与工厂形状（{ apply, inject }）
 *   3. 三个槽位：sidebar.panellist(id=wiki-brain) / main(key=wiki-brain) / shell.overlay(id=wiki-brain)
 *   4. 侧栏图标能在没有真实 DOM 的情况下渲染成 svg
 *   5. 入口激活 → 调 `window.open('/wiki-brain/', '_blank')` 开新标签页，
 *      **不渲染浮层**，并把导航高亮退回会话（selectPanel(null)）
 *   6. 弹窗被拦截（window.open 返回 null / 抛错）→ 回退 iframe 浮层 + console.warn，
 *      且浮层内容仍是 `/wiki-brain/` 的 iframe、不画按钮
 *   7. 浮层里点「关闭」的 postMessage 桥仍然有效
 *   8. require('react-dom') 抛错时不抛异常（懒解析 + 退化就地渲染）
 */

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = dirname(HERE)
const CLIENT_PATH = join(REPO, 'lib', 'client.js')
const CLIENT_SOURCE = readFileSync(CLIENT_PATH, 'utf8')

/**
 * 跑一遍 lib/client.js，返回它交给 __ModuleLoader__.load 的那个模块。
 * @param {{ openMode?: 'window' | 'null' | 'throw' }} [options]
 *   openMode 决定假 `window.open` 的行为：
 *   - 'window'（默认）：返回一个假窗口对象（= 浏览器接受了这次打开）
 *   - 'null'：返回 null（= 弹窗被拦截）
 *   - 'throw'：抛错（= 某些环境/扩展直接报错）
 * @returns {{ id: string, factory: Function, warnings: string[], opened: any[] }}
 */
function loadClientModule(options = {}) {
  const openMode = options.openMode ?? 'window'
  const loaded = []
  const warnings = []
  /** 记录每次 window.open 的实参，以及成功时返回的假窗口（供断言 opener 被切断）。 */
  const opened = []
  /** @type {Map<string, Function[]>} */
  const listeners = new Map()
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(mod) {
          loaded.push(mod)
        },
      },
      open(url, target, features) {
        const call = { url, target, features, win: null }
        opened.push(call)
        if (openMode === 'throw') throw new Error('popup blocked by policy')
        if (openMode === 'null') return null
        call.win = { closed: false, opener: { leaked: true } }
        return call.win
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, [])
        listeners.get(type).push(fn)
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type) || []
        const index = list.indexOf(fn)
        if (index >= 0) list.splice(index, 1)
      },
    },
    document: { body: { tag: 'body' } },
    console: {
      warn: (...args) => warnings.push(args.join(' ')),
      error: (...args) => warnings.push(args.join(' ')),
      log() {},
    },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  }
  vm.runInNewContext(CLIENT_SOURCE, sandbox, { filename: 'lib/client.js' })
  assert.equal(loaded.length, 1, '客户端脚本必须恰好调用一次 __ModuleLoader__.load')
  /** 模拟一条 message 事件（父页面视角）。 */
  function emit(type, event) {
    for (const fn of listeners.get(type) || []) fn(event)
  }
  return {
    ...loaded[0],
    warnings,
    emit,
    opened,
    listenerCount: (type) => (listeners.get(type) || []).length,
  }
}

/** 假 React：只实现 client.js 用到的 API，hook 同步执行以便观察副作用。 */
function fakeReact() {
  const React = {
    Fragment: 'Fragment',
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children: children.flat() }
    },
    useEffect(fn) {
      fn()
    },
    useState(initial) {
      return [initial, () => {}]
    },
    // 直接读快照，等价于"订阅但永不通知"的最小实现。
    useSyncExternalStore(_subscribe, getSnapshot) {
      return getSnapshot()
    },
  }
  return React
}

/** 假 react-dom：createPortal 只记录目标容器。 */
function fakeReactDom() {
  return {
    createPortal(node, container) {
      return { type: 'portal', node, container }
    },
  }
}

/**
 * 造工厂的 require 桩。
 * @param {{ reactDomThrows?: boolean }} [options]
 */
function makeRequire(options = {}) {
  const React = fakeReact()
  return (id) => {
    if (id === 'react') return React
    if (id === 'react-dom') {
      if (options.reactDomThrows === true) throw new Error('Cannot find module react-dom')
      return fakeReactDom()
    }
    throw new Error('unexpected require: ' + id)
  }
}

/** 从 vm 里取出的对象原型来自另一个 realm，深比较前先在本地重建普通对象。 */
function plain(value) {
  return JSON.parse(JSON.stringify(value))
}

/**
 * 造客户端 ctx：effect 立即执行、slots.inject 立即执行、slots.register 记账。
 * @returns {{ ctx: any, registrations: any[], injected: string[], effects: string[] }}
 */
function makeClientCtx(layout = null) {
  const registrations = []
  const injected = []
  const effects = []
  const ctx = {
    get(name) {
      return name === 'layout' ? layout : undefined
    },
    effect(execute, label) {
      effects.push(label)
      execute()
      return () => {}
    },
    slots: {
      inject(name, execute) {
        injected.push(name)
        return execute()
      },
      register(options, component) {
        registrations.push({ options, component })
        return () => {}
      },
    },
  }
  return { ctx, registrations, injected, effects }
}

test('lib/client.js 通过语法检查（等价 node --check）', () => {
  assert.doesNotThrow(() => {
    execFileSync(process.execPath, ['--check', CLIENT_PATH], { stdio: 'pipe' })
  }, 'node --check lib/client.js 必须通过')
})

test('脚本以 window.__ModuleLoader__.load 注册，id 为完整包名', () => {
  const mod = loadClientModule()
  assert.equal(mod.id, '@dsh-external/wiki-brain')
  assert.equal(typeof mod.factory, 'function')
})

test('工厂返回 { apply, inject }，inject 只声明 slots', () => {
  const mod = loadClientModule()
  const exported = mod.factory(makeRequire())
  assert.equal(typeof exported.apply, 'function')
  assert.deepEqual(plain(exported.inject), ['slots'])
})

test('apply 注册侧栏入口、同名 main 面板与全屏浮层', () => {
  const mod = loadClientModule()
  const exported = mod.factory(makeRequire())
  const { ctx, registrations, injected } = makeClientCtx()
  assert.doesNotThrow(() => exported.apply(ctx))

  const byName = (name) => registrations.filter((entry) => entry.options.name === name)
  assert.deepEqual(injected, ['sidebar.panellist', 'main', 'shell.overlay'])

  const [sidebar] = byName('sidebar.panellist')
  assert.ok(sidebar, '必须注册 sidebar.panellist')
  assert.equal(sidebar.options.id, 'wiki-brain')
  assert.equal(typeof sidebar.options.label, 'function')
  assert.equal(sidebar.options.label(), '知识星图')
  assert.equal(typeof sidebar.component, 'function')

  // 契约：panellist 的 id 必须有同名 main 面板（ctx.layout.selectPanel 否则抛错）。
  const [main] = byName('main')
  assert.ok(main, '必须注册同名 main 面板')
  assert.equal(main.options.key, 'wiki-brain')

  const [overlay] = byName('shell.overlay')
  assert.ok(overlay, '必须注册 shell.overlay 浮层')
  assert.equal(overlay.options.id, 'wiki-brain')
  assert.equal(overlay.options.order, 100)
  assert.equal(typeof overlay.component, 'function')
})

test('侧栏图标渲染成 24×24 的 svg，图标组件不吃 DOM', () => {
  const mod = loadClientModule()
  const exported = mod.factory(makeRequire())
  const { ctx, registrations } = makeClientCtx()
  exported.apply(ctx)
  const glyph = registrations.find((entry) => entry.options.name === 'sidebar.panellist').component

  const normal = glyph({ size: 18, active: false })
  assert.equal(normal.type, 'svg')
  assert.equal(normal.props.viewBox, '0 0 24 24')
  assert.equal(normal.props.width, 18)
  assert.equal(normal.props['aria-hidden'], 'true')

  const active = glyph({ size: 16, active: true })
  assert.equal(active.props.width, 16)
  assert.equal(active.props.style.opacity, 1)
  assert.equal(normal.props.style.opacity, 0.72)
})

test('入口激活 → window.open 打开 /wiki-brain/ 新标签页，不渲染浮层，导航高亮退回会话', () => {
  const mod = loadClientModule()
  const exported = mod.factory(makeRequire())
  const calls = []
  const layout = { selectPanel: (next) => calls.push(next) }
  const { ctx, registrations } = makeClientCtx(layout)
  exported.apply(ctx)

  const overlay = registrations.find((entry) => entry.options.name === 'shell.overlay').component
  const activation = registrations.find((entry) => entry.options.name === 'main').component

  assert.equal(overlay({}), null, '未激活时浮层必须渲染 null')
  assert.equal(activation({}), null, 'main 适配器自身不渲染内容')

  assert.equal(mod.opened.length, 1, '激活时必须调一次 window.open')
  const call = mod.opened[0]
  assert.equal(call.url, '/wiki-brain/', '新标签页要开同源独立页面')
  assert.equal(call.target, '_blank', '必须开新标签页')
  assert.equal(
    call.features,
    undefined,
    '不能把 noopener 写进 features：带 noopener 时 window.open 返回 null，就分不清"成功"与"被拦截"了',
  )
  assert.equal(call.win.opener, null, '打开后要手动切断 opener（等价 noopener 的安全效果）')

  assert.equal(overlay({}), null, '正常路径不该再渲染浮层')
  assert.deepEqual(calls, [null], '激活后要把导航高亮退回会话，不能停在空白面板上')
  assert.deepEqual(mod.warnings, [], '正常路径不该有 warn')
})

test('同一次点击里激活 effect 跑两遍（StrictMode 双跑）只开一个标签页且不留空白面板', () => {
  const mod = loadClientModule()
  const exported = mod.factory(makeRequire())
  const calls = []
  const { ctx, registrations } = makeClientCtx({ selectPanel: (next) => calls.push(next) })
  exported.apply(ctx)
  const activation = registrations.find((entry) => entry.options.name === 'main').component

  activation({})
  activation({})
  assert.equal(mod.opened.length, 1, '去抖窗口内重复激活不能再叠一个标签页')
  assert.ok(calls.length >= 1 && calls.every((next) => next === null), '每次激活都要把导航高亮退回会话，不能留空白面板')
})

test('window.open 返回 null（弹窗被拦截）→ 回退 iframe 浮层并 console.warn', () => {
  const mod = loadClientModule({ openMode: 'null' })
  const exported = mod.factory(makeRequire())
  const calls = []
  const layout = { selectPanel: (next) => calls.push(next) }
  const { ctx, registrations } = makeClientCtx(layout)
  exported.apply(ctx)

  const overlay = registrations.find((entry) => entry.options.name === 'shell.overlay').component
  const activation = registrations.find((entry) => entry.options.name === 'main').component

  assert.equal(overlay({}), null, '打开前浮层不渲染')
  assert.equal(activation({}), null, 'main 适配器自身不渲染内容')
  assert.equal(mod.opened.length, 1, '先尝试过一次新标签页')

  const rendered = overlay({})
  assert.ok(rendered, '被拦截后必须回退到浮层，功能不能丢')
  assert.equal(rendered.type, 'portal', '浮层仍通过 createPortal 挂到 document.body')
  assert.deepEqual(plain(rendered.container), { tag: 'body' })

  const frame = rendered.node.children.find((child) => child && child.props && child.props['data-wiki-brain-frame'] === '1')
  assert.ok(frame, '浮层里必须有 iframe')
  assert.equal(frame.type, 'iframe')
  assert.equal(frame.props.src, '/wiki-brain/')

  // 「新窗口打开 / 关闭」由星图前端渲染在左侧栏底部（iframe 内），浮层里不该再有按钮。
  const actions = rendered.node.children
    .flatMap((child) => child.children ?? [])
    .filter((node) => node && node.props && node.props['data-wiki-brain-action'])
  assert.deepEqual(actions, [], '浮层里不该再画按钮')

  assert.ok(
    mod.warnings.some((line) => line.includes('[wiki-brain]') && line.includes('拦截')),
    '被拦截时要在 console.warn 里说明降级原因（不弹错误 UI）',
  )
  assert.deepEqual(calls, [], '回退浮层时不要顺手把导航退回会话（浮层还要盖在上面）')
})

test('window.open 抛错（扩展/浏览器策略拦截）→ 同样回退浮层，不向外抛', () => {
  const mod = loadClientModule({ openMode: 'throw' })
  const exported = mod.factory(makeRequire())
  const { ctx, registrations } = makeClientCtx({ selectPanel() {} })
  exported.apply(ctx)

  const overlay = registrations.find((entry) => entry.options.name === 'shell.overlay').component
  const activation = registrations.find((entry) => entry.options.name === 'main').component

  assert.doesNotThrow(() => activation({}), 'window.open 抛错不能漏出去（会拖垮客户端插件树）')
  assert.ok(overlay({}), '抛错也要回退到浮层')
  assert.ok(
    mod.warnings.some((line) => line.includes('[wiki-brain]') && line.includes('抛错')),
    '应在 console.warn 里记录抛错原因',
  )
})

test('iframe 里点「关闭」→ postMessage 关掉浮层并退回会话面板', () => {
  // 只有回退（浮层）路径才有可关的浮层，所以这里用"被拦截"的假 window。
  const mod = loadClientModule({ openMode: 'null' })
  const exported = mod.factory(makeRequire())
  const calls = []
  const layout = { selectPanel: (next) => calls.push(next) }
  const { ctx, registrations } = makeClientCtx(layout)
  exported.apply(ctx)

  const overlay = registrations.find((entry) => entry.options.name === 'shell.overlay').component
  const activation = registrations.find((entry) => entry.options.name === 'main').component

  assert.equal(overlay({}), null, '打开前浮层不渲染')
  activation({})
  assert.notEqual(overlay({}), null, '激活后浮层应打开')

  // 不是我们发的消息：忽略
  mod.emit('message', { data: { hello: 'world' } })
  assert.notEqual(overlay({}), null, '无关消息不该关浮层')

  // 星图前端点「关闭」发的消息
  mod.emit('message', { data: { source: 'wiki-brain', type: 'close' } })
  assert.equal(overlay({}), null, '收到关闭消息后浮层必须消失')
  assert.deepEqual(calls, [null], '关闭时要把导航高亮退回会话面板')
})

test('require("react-dom") 失败时不抛异常，浮层退化为就地渲染', () => {
  const mod = loadClientModule({ openMode: 'null' })
  const exported = mod.factory(makeRequire({ reactDomThrows: true }))
  const { ctx, registrations } = makeClientCtx({ selectPanel() {} })
  assert.doesNotThrow(() => exported.apply(ctx))

  const activation = registrations.find((entry) => entry.options.name === 'main').component
  activation({})
  const overlay = registrations.find((entry) => entry.options.name === 'shell.overlay').component

  let rendered
  assert.doesNotThrow(() => {
    rendered = overlay({})
  })
  assert.equal(rendered.type, 'div', 'createPortal 不可用时应该就地渲染 div')
  assert.equal(rendered.props['data-wiki-brain-overlay'], '1')
  assert.ok(mod.warnings.some((line) => line.includes('react-dom')), '应在 console.warn 里说明降级原因')
})

test('槽位注册抛错时 apply 不抛异常（只 console.warn）', () => {
  const mod = loadClientModule()
  const exported = mod.factory(makeRequire())
  const ctx = {
    get: () => undefined,
    effect() {
      throw new Error('fiber disposed')
    },
    slots: { inject() {}, register() {} },
  }
  assert.doesNotThrow(() => exported.apply(ctx))
  assert.ok(mod.warnings.some((line) => line.includes('槽位注册失败')), '应记录一条中文降级日志')
})
