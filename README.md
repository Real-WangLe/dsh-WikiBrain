<div align="center">
  <img src="icon.svg" alt="wiki-brain" width="76" height="76" />
  <h1>wiki-brain · 知识星图</h1>
  <p><b>把资料编译成互链、可审计的 Markdown 知识库 —— 在知识星图上看，用 AI 带引用地查。</b></p>
</div>

<div align="center">
  <a href="https://github.com/Real-WangLe/dsh-WikiBrain"><img alt="version" src="https://img.shields.io/badge/version-0.1.3-2ea44f?style=for-the-badge" /></a>
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-MIT-3DA639?style=for-the-badge" /></a>
  <img alt="DSH plugin" src="https://img.shields.io/badge/DSH-plugin-4B8BBE?style=for-the-badge" />
  <img alt="node" src="https://img.shields.io/badge/node-%E2%89%A522.13-339933?style=for-the-badge&logo=node.js&logoColor=white" />
  <a href="https://github.com/Real-WangLe/dsh-WikiBrain/actions/workflows/tests.yml"><img alt="tests" src="https://github.com/Real-WangLe/dsh-WikiBrain/actions/workflows/tests.yml/badge.svg?branch=main" /></a>
</div>

<div align="center">
  <sub>中文 | <a href="README-EN.md">English</a></sub>
</div>

<p align="center">
  <img src="docs/screenshots/01-overview.png" alt="知识星图全貌：左栏导航、中间 3D 星图、右侧 AI 问答" />
</p>
<p align="center"><sub>一屏全貌：左栏导航 · 中间按页面链接自动排布的 3D 知识星图 · 右侧带引用的 AI 问答（截图为随插件发布的 351 页示例知识库）</sub></p>

---

## 这是什么

一个 **DSH（DeepSeek Harness）插件**：把散落的笔记、论文摘要、工程复盘交给模型，在**写入时**编译成
互链的 Markdown 知识页并持续维护；查询时读已经综合好的页面，而不是每次现切现查。

主叙事是 **LLM Wiki 模式**（Karpathy，2026-04）与 **Open Knowledge Format（OKF v0.3）**（Google Cloud，2026-06）。
三条边界先说清楚：

- **知识是文件，不是黑盒索引**：每页 = YAML frontmatter + Markdown，能 git 版本化，工具坏了数据还在，Obsidian 之类的工具也能直接打开。
- **可追溯、可复核**：每条结论用脚注追到原始资料；页面有信任信号灯（已复核 / 待复核 / 有矛盾）；资料不足时问答**拒答**而不是编造。
- **复用宿主模型**：作为插件运行，直接用 DSH 已配置的模型，不读 API key、不跑本地模型、不需要额外部署。

## 功能

| 能力 | 说明 |
|---|---|
| 知识库管理 | **装完即用**：自带示例知识库「LLM 通用知识库」（约 350 页、六类齐全，安装时播种到 `$DSH_HOME/wiki-brain/`，只播一次、不覆盖同名库、可用 `seedExample: false` 关闭）。设置里列出根目录下所有库，点一下切换；可以再新建一个，也可以在行右侧删除（二次确认：手打库名后物理删除整个目录）。另有「打开离线演示」入口（`?demo=1`）内置 33 页前端演示数据，供未登录/加载失败时预览界面 |
| 界面布局 | 「资料 / 待确认 / 设置」从侧面板右边框拖动调宽（默认 372px，最大随星图区宽度收缩）；右侧 AI 问答面板也可拖宽（320–720px）；宽度写入本地，双击把手复位。左侧导航图标栏固定 |
| 模型选择 | 设置里列出 DSH 已配置的渠道与模型，可以给**当前知识库**单独指定一个（存在 `.wiki-brain/model.json`），也可以一键回到「跟随 DSH 默认」；不碰你的会话默认模型 |
| 资料入库 | 「从本机导入…」选多个文件或整个文件夹，复制进该库的 `raw/`（同名跳过、不覆盖）；也可以在文件管理器里直接扔进 `raw/` |
| 知识编译 | 两阶段（规划 → 逐页写入）：先「预览改动」看会新建/更新哪些页（只算不写），确认后「写入」；内容哈希幂等、失败零写入、断点续跑 |
| 批量操作 | 「资料」里可勾选多份做**批量预览 / 批量写入**（逐份执行、失败不中断、最后汇总）；「待确认」里可全选、批量复核 / 批量忽略（默认跳过有页面矛盾的条目） |
| 人工复核 | 只有人能写复核记录；正文被别人改过，内容哈希不符就自动失效、亮黄灯 |
| 冲突标记 | 页面间矛盾写进 frontmatter，图上红环 + 矛盾对比卡片（两边原话 + 出处） |
| 带引用问答 | 检索 → 分步作答，每步带可点引用；依据先亮、答案后到（SSE 两段式）；资料不足 / 检索为空时明确拒答。追问会带上最近几轮问答（设置里可配 8–64 轮，默认 16；只作背景，引用仍须来自本次检索）|
| 知识星图 | 3D / 2D；**布局按页面之间的链接自动排**（相连的页挨得近，不按类型分区），球面均匀铺满、不留空洞；按「页面类型」上色（案例 / 概念 / 实体 / 流程 / 总览 / 资料）；**默认只画降密主干**——双向互链合并成一条线（亮线），单向弱边若已有 ≤2 跳可见路径就隐藏（暗线），互链全保留、原度 ≥2 的页面至少保留 2 条可见边；点工具栏「全部关系」看全部，选中 / 悬停页面临时展开它的全部关系；点图例只压暗其它类型并把镜头框到该类节点；标签分级、键盘可达；提问时被引用的页面点亮、其余压暗 |
| 配色与外观 | 三套内置配色 **A / B / C**，点工具栏「配色」在**上拉菜单**里切换，也可以**新建自己的方案**（自建最多 6 套）；「调色盘」可微调 8 个颜色（6 个类型 + 矛盾 + 选中），实时预览、**保存方案**（替换当前方案）；内置方案能「恢复默认」，自建方案能删除。图谱布局另有**类型吸附系数**滑杆（0 = 完全按链接，越大同类型越抱团），按知识库分别记住 |
| 页面详情 | Markdown 渲染（DOMPurify 白名单）、出链 / 入链、脚注溯源、历史版本与行级 diff、回滚、退役、删除与恢复 |
| 待确认队列 | 点条目在右侧「文档内容」面板读正文，面板里直接「标记已复核」（复核人姓名只问一次、之后点一下即完成）；行内「复核」也直接生效；批量复核 / 批量忽略**默认跳过有页面矛盾的条目**并提示；「深度检查」按页面类型抽样、只出建议，可一键**复制修复指令**给 Agent 执行 |
| 健康检查 | 矛盾、过期、孤页、死链、未复核；结果进「待确认」面板 |
| 目录监听 | 外部直接改文件 → 防抖后自动重建；监听不可用时降级轮询 |
| Agent 工具 | `wiki_status`、`wiki_search`、`wiki_read`、`wiki_ask`、`wiki_ingest`、`wiki_lint`，可在对话里直接让 Agent 整理资料 |

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/02-ask.png" alt="带引用的 AI 问答" /></td>
    <td width="50%"><img src="docs/screenshots/03-detail.png" alt="页面详情" /></td>
  </tr>
  <tr>
    <td align="center"><sub>带引用问答：先亮依据（可点回页面），再给分步答案，可复制 Markdown</sub></td>
    <td align="center"><sub>页面详情：正文 / 类型与信任状态 / 标签 / 出链入链 / 复核与历史</sub></td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/screenshots/04-import.png" alt="资料面板：导入文件或文件夹到 raw/" /></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><sub>资料面板：「导入文件 / 导入文件夹」把资料复制进该库的 <code>raw/</code>，同名跳过；预览只算不写，写入才落盘</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/05-settings.png" alt="设置：多库 / 模型 / 吸附系数" /></td>
    <td width="50%"><img src="docs/screenshots/06-palette.png" alt="配色菜单：A / B / C 与新建方案" /></td>
  </tr>
  <tr>
    <td align="center"><sub>设置：多库切换、新建/删除、给本库指定模型、类型吸附系数滑杆</sub></td>
    <td align="center"><sub>配色：上拉菜单切换 A / B / C，新建自定义方案，调色盘实时微调</sub></td>
  </tr>
</table>

## 安装

前置：**Node ≥ 22.13**、**DSH ≥ 0.2.1-rc.5**，以及一个能运行 `dsh web` 的 profile（默认 `web`）。
插件会复用该 profile 里已配置好的模型，所以**不需要在这里填任何 key**。

> 仓库：**https://github.com/Real-WangLe/dsh-WikiBrain**（仓库名 `dsh-WikiBrain`；插件包名仍是
> `@dsh-external/wiki-brain`，两者不一致是正常的）。
> 插件**不发布 npm 包**，只通过 GitHub 仓库（或本地文件夹）安装。

### 方式一：从 GitHub 安装（推荐）

```bash
dsh plugin --profile web add github:Real-WangLe/dsh-WikiBrain
```

装完**重启 `dsh web`**，侧栏出现「知识星图」。
这种方式下 `web/app.js` 已经随仓库提供（预构建产物），不需要本地再打包。

### 方式二：拉源码，从本地文件夹安装

```bash
git clone https://github.com/Real-WangLe/dsh-WikiBrain.git
cd dsh-WikiBrain
npm install                      # 连 devDependencies 一起装（想跑测试/重打包）；只跑插件可用 npm install --omit=dev

dsh plugin --profile web add link:"$PWD"
# 重启 dsh web
```

> 改了前端（`web/src/`）之后要 `npm run build:web` 重新生成 `web/app.js`，否则页面还是旧的。

### 第一次打开

重启后点侧栏「知识星图」，**装完即用**：插件自带一份已经编译好的示例知识库
「**LLM 通用知识库**」（约 350 页、六类页面齐全：Source / Entity / Concept / Procedure / Case / Overview），
打开就能浏览星图、点页面读正文、直接做带引用的 AI 问答，不需要先导入任何文件。

它是**真实知识库**，不是演示壳：可以编辑、复核、标矛盾、退役、删除，也可以继续往里导入自己的资料。
播种规则：只在第一次安装时复制一次（目标库已存在则**绝不覆盖**）；用户删掉它之后不会被重新塞回来；
配置里 `seedExample: false` 可关闭；想从头开始就用设置页「新建知识库」建一个空库。

想自己从零建库：

1. **新建知识库**：只填知识库名称，点「创建并开始使用」；
2. 进入后到「资料」面板，用「从本机导入…」把资料放进 `raw/`（同名跳过、不覆盖）；
3. 点「预览」看模型准备新建/更新哪些页，确认后「写入」。

知识库默认放在 `$DSH_HOME/wiki-brain/<库名>/`；一个根目录下可以有多个库，界面里可切换。

> 侧栏「知识星图」入口会**在新标签页打开**独立页面（浏览器拦截弹窗时自动回退到页内全屏浮层），两者界面一致。

## 配置（可选）

插件默认即可用。需要改时，在 profile 的 `cordis.patch.yml` 里按 `id` 覆盖：

```yaml
- id: wiki-brain
  config:
    root: /path/to/知识库根目录   # 默认 $DSH_HOME/wiki-brain
    kb: 我的库                    # 默认：root 下第一个库
    askMaxTokens: 3200            # 问答输出上限
    seedExample: true             # 首次安装播种示例知识库（LLM 通用知识库）；false = 装完是空目录
    seedKb: LLM通用知识库          # 示例库的目录名
    seedDir: null                 # 示例库资产目录；null = 插件包内 assets/llm-kb
    ingestMaxTokens: null         # 编译输出上限；null = 跟随 DSH 模型配置（默认）
    askTimeoutMs: 120000
    ingestTimeoutMs: 300000
    concurrency: 3                # 同页串行、最多 3 页并行（想给聊天让通道就调到 1）
    git: false                    # true = 每次写入后 git 提交知识库
```

## 知识库格式

```
<root>/<库名>/
├── index.md              # OKF 根索引：okf_version / title / description（主题词表已退役）
├── raw/                  # 原始资料（md/txt/csv/json/log/docx/xlsx/pdf/图片）
├── source/ entity/ concept/ procedure/ case/ overview/   # 知识页（YAML frontmatter + Markdown）
├── log.md                # 编译日志
├── AGENTS.md             # 知识库约定（模型读写页面前先读它）
└── .wiki-brain/          # manifest（哈希幂等）、graph.json（坐标）、search.sqlite（检索索引）、
                           # settings.json / cohesion.json / model.json（每库偏好）、history（历史快照）、
                           # trash（删除可恢复）、staging（编译暂存）、ask-sessions.json
```

- 逐条结论用脚注 `[^来源id]` 归属到 `sources[].id`，`sources[].resource` 指向 `raw/` 原件。
- 信任字段：`generated`（机器生成记录）、`verified`（只记人）、`x-wiki-brain-content-hash`、`x-wiki-brain-conflicts`。
- 适用规模约 **100 份资料 / 500 个页面**；超出后检索质量下降，界面会显示规模提示。

## 开发与验证

```bash
npm install
npm run build:web        # esbuild 打包 web/src → web/app.js（构建产物随仓库提供）
npm test                 # 单测（node:test，582 项）
npm run e2e              # 无头 Chrome + 夹具（假 API / 假模型），41 条用户流程（需要本机 Chrome）
node test/e2e/real.mjs   # 真栈 e2e：真实宿主 + 真实 API（只有 LLM 是假的），需要一份示例知识库放在 examples/
npm run eval             # 提示词评测（5 套 60 用例；需要宿主模型凭据，端点用 WIKI_BRAIN_EVAL_BASE_URL 指定）
```

当前状态（2026-12-19，本机自测）：单测 **582/582**、假 API e2e **41/41**、真栈 e2e **10/10**、**mock 评测 60/60**。
GitHub Actions（`.github/workflows/tests.yml`）在 push / PR 时自动跑单测，徽章显示真实状态。
（真栈 e2e 需要一份本机临时知识库做输入：把任意知识库放到 `examples/sample-kb` 即可，该目录不进仓库。
真实模型评测需要宿主模型凭据，用 `WIKI_BRAIN_EVAL_BASE_URL` 指定端点自行跑。）

> 跑 e2e 需要本机有 Chrome（默认 `/usr/bin/google-chrome`，可用 `CHROME_PATH` 指定路径；macOS 一般是
> `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`）。单测不需要浏览器。

## 已知限制

- 单用户、本机、回环地址：不做权限与协作。
- 检索是关键词（FTS5 trigram + 一跳图扩展），不是向量检索。
- 扫描件 PDF 的 OCR、文件夹自动触发编译、移动端适配都还没做。
- 导入是**复制**语义：同名文件一律跳过（不覆盖）；单文件 ≤ 20 MB。
- 配色方案：内置 3 套 + 自建最多 6 套；调色盘按桌面端设计，移动端未专门适配。

## 目录结构

```
lib/                 host 半：装配（index.js）、浏览器半（client.js）、host 模块（lib/host/*）
web/                 星图前端（index.html + styles.css + src/*.js + 预构建 app.js）
locale/              插件名称与描述的 i18n
scripts/             构建前端、生成解析夹具
test/                单测 + 假 API e2e（无头 Chrome）
evals/               提示词评测套件与基线
docs/screenshots/    README 用的界面截图
```

插件**内置一份真实可用的示例知识库**（`assets/llm-kb`，安装时播种到 `$DSH_HOME/wiki-brain/`）：
装好即可浏览与问答，不需要先导入资料；示例库只播一次、不覆盖同名库、可用 `seedExample: false` 关闭。
另外 `?demo=1` 是纯前端的**离线演示**（33 页、零后端请求），只用于预览界面，与示例库无关。

## 许可与致谢

本项目以 **MIT** 协议发布，见 [LICENSE](LICENSE)。

基于以下开源组件二次开发（版本见 `package.json`）：
`yaml`（ISC）、`d3-force-3d`（MIT）、`pdfjs-dist`（Apache-2.0）、`mammoth`（BSD-2-Clause）、
`xlsx`（Apache-2.0）、`turndown` / `turndown-plugin-gfm`（MIT）、`three`（MIT）、
`3d-force-graph`（MIT）、`marked`（MIT）、`dompurify`（MPL-2.0 或 Apache-2.0）、
`esbuild`（MIT）、`puppeteer-core`（Apache-2.0，仅测试与截图用）。

**自研部分**：知识编译流水线、信任与冲突机制、知识星图前端。内置到 `web/app.js` 的第三方组件与其许可见
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。
README 截图使用内置离线演示数据（`?demo=1`，33 页，公开的 AI 主题：LLM 架构、预训练/后训练、
推理部署、评测、Agent 与 RAG）拍摄，界面与随插件发布的示例知识库完全一致；演示数据只用于预览界面，
不会写进任何知识库。

---

<div align="center">
  <sub>Made for people who fix things. 如果它对你有用，欢迎开 issue 或提 PR。</sub>
</div>
