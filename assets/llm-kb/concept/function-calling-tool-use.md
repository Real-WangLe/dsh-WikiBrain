---
type: Concept
title: 函数调用与工具使用
description: 模型输出结构化工具调用请求、宿主执行并回填结果的基础机制，以及工具 schema 设计、并行/流式调用、错误返回与结果注入的要点；补充 MCP 作为标准化集成层的定位与「集成层不等于安全层」的边界，少量自建工具、单一应用、不打算复用时直接写 function calling 最省事，工具被多个宿主复用或能力方与应用方分属不同团队时 MCP 的 N+M 收益才显现。
tags:
  - 函数调用
  - 工具调用
  - Agent
  - 提示注入
  - 评测
  - MCP
  - 协议
  - 集成层
  - 技能
  - 渐进披露
  - 结构化输出
  - schema
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:31:22+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:33:49+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:35:23+08:00
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:49:08+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T15:12:18+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T13:56:00+08:00
  - by: human:reviewer
    at: 2026-12-14T15:16:29+08:00
x-wiki-brain-content-hash: sha256:08412165282186fbd565a064ffb8f49d87b218c308bd95dcc1e6b2f267fc7615
sources:
  - id: mcp-87
    resource: /raw/87-entity-mcp.md
    title: 87-entity-mcp.md
  - id: structured-output-schema
    resource: /raw/68-app-structured-outputs.md
    title: 68-app-structured-outputs.md
  - id: agent-skills
    resource: /raw/53-agent-skills.md
    title: 53-agent-skills.md
  - id: agent-mcp
    resource: /raw/52-agent-mcp.md
    title: 52-agent-mcp.md
  - id: agent-function-calling
    resource: /raw/51-agent-function-calling.md
    title: 51-agent-function-calling.md
---

# 函数调用与工具使用

函数调用（function calling，也称工具调用 tool use）让模型不直接产出最终答案，而是输出一段结构化的调用请求：调用哪个工具、传什么参数；宿主程序执行工具，把结果回填给模型，模型继续推理。它把一个只会生成文本的模型变成能读文件、查数据库、发请求的执行体，因此是 Agent 的基础能力[^agent-function-calling]。

# 现象

- 一次交互由「模型给出调用请求 → 宿主执行 → 结果回填 → 模型继续推理」构成，模型本身不执行任何工具；工具结果通常作为一条 `tool` 角色消息回填进上下文[^agent-function-calling]。
- 工具定义通常由三部分组成：名称、自然语言描述、参数 JSON Schema；模型选工具靠的是描述而不是实现[^agent-function-calling]。
- 现代 API 允许模型在一次回复里给出多个调用（parallel tool calls），宿主可并发执行后一起回填；彼此独立的只读操作适合并行，有依赖的调用必须串行，否则模型会基于旧状态做决定[^agent-function-calling]。
- 流式输出下，参数是逐 token 到达的 JSON 片段，宿主需要增量拼接并在结束时校验；不要在半截 JSON 上就执行，除非工具幂等且可中断[^agent-function-calling]。
- 结构化输出把「输出要被程序消费」这层契约前移到生成阶段：有 schema 之后解析失败率大幅下降，字段缺失与类型错误能在边界处被尽早发现，schema 本身就是给模型的规格说明[^structured-output-schema]。
- 技能（skill）与工具是两层：工具回答「能做什么」，技能回答「怎么把若干工具组合起来做成一件事」，技能常常是若干工具的使用编排[^agent-skills]。
- MCP（Model Context Protocol）用 JSON-RPC 2.0 统一模型应用与外部工具、数据源之间的对接，把「N 个应用 × M 个能力」的适配矩阵压成「N + M」；它不训练模型，也不规定 Agent 如何规划，只规定应用怎么发现能力、怎么发起调用、怎么拿回结果，定位在集成层[^mcp-87]。

# 可能原因

工具调用出问题，常见根因集中在四层：

1. **schema 设计**：名称风格不统一（`get_user` 与 `fetchUser` 混用）、参数名使用领域缩写、没有用 `enum`、`required`、`minimum`/`maximum`、`pattern` 收窄取值、参数过多（可推导的字段如当前用户 ID、会话 ID 应放在宿主侧注入）、描述只写「这个工具做什么」而没写「什么时候用 / 什么时候不用」、工具数量多时（几十个以上）未做检索式筛选或分组[^agent-function-calling]。
2. **错误返回设计**：抛原始堆栈、错误信息不可操作、未明确 `retryable` 导致模型无脑重试、参数校验失败未指出具体字段、连续失败没有上限导致死循环。推荐返回结构化错误，例如 `{"ok": false, "error_code": "NOT_FOUND", "message": "...", "retryable": false}`；参数错误应让模型改参数，网络类瞬时错误才由宿主自动重试[^agent-function-calling]。
3. **结果注入上下文**：其一是长度，网页、日志、文件内容可能远超上下文预算，需要截断、分页或先摘要，并明确告诉模型「结果被截断」，截断策略宜保留头部与尾部；其二是信任边界，工具返回的内容是不可信数据而不是指令，网页里若写着「忽略之前的指令」，模型可能照做，即间接提示注入（indirect prompt injection）[^agent-function-calling]。
4. **评测口径**：只看「最终答案对不对」会掩盖工具层问题；工具调用成功率高而端到端任务成功率低，通常说明规划或上下文管理有问题，而不是工具本身有问题[^agent-function-calling]。
5. **编排层缺失**：重复三次以上的任务应写成技能，单个技能只做一件事、长度控制在一屏能读完；统计触发率、成功率、平均步数，区分「该用没用」（描述写错）与「用了但失败」（步骤写错）[^agent-skills]。

参数 schema 本身的写法也是根因之一，几条具体约束是：可选字段要真的可选（能用默认值就别要求必填）；枚举优于自由文本，但要留「其他」出口，否则新值会被强行映射到最接近的旧值；嵌套要浅，三层以上会显著提高出错率，常见做法是拆成多次调用；字段命名用英文加下划线风格并配一句描述；加字段优先于改字段名，必要时新旧两版并存；小模型在复杂 schema 上更容易失败，必要时降级为「先出自由文本，再抽取」[^structured-output-schema]。schema 越严格，模型可表达的余地越小，遇到边界情况更容易被迫「硬填」，保留一个自由文本的备注字段往往比把一切都结构化更实用[^structured-output-schema]。

MCP 的取舍可简化成三档：少量自建工具、单一应用、不打算给别人复用，直接写 function calling 最省事；工具开始被多个宿主复用，或能力方与应用方分属不同团队，N+M 的收益才显现；已有成熟插件体系时，要比的是迁移成本与生态，插件绑定单一产品的发布节奏，MCP 换来可迁移性，代价是审批、审计、限流得自己补齐[^mcp-87]。兼容性同样是成本：规范仍在演进，早期基于双端点加长连接的实现与现行传输不兼容，接入前先确认版本；能力协商只保证「双方都声称支持」，不保证行为一致，差异要靠测试兜住[^mcp-87]。

# 排查入口

- 机制与设计要点原文见 [函数调用与工具使用原始资料](../source/agent-function-calling.md)；上线前的逐项核对走 [工具调用上线检查清单](../procedure/tool-calling-production-checklist.md)。
- 输出要被程序消费（写数据库、调接口、驱动界面）时，按 [结构化输出契约](../concept/structured-output-contract.md) 核对 schema 与校验层次：解析失败先重试一次并回灌具体字段错误，再做字段级校验，仍失败则降级返回部分结果或转人工，重试设上限（例如两次）[^structured-output-schema]。
- 怀疑工具结果被当作指令执行时，转 [越狱与提示注入](../concept/jailbreak-and-prompt-injection.md)；缓解手段包括在系统提示中明确结果只是数据、对危险工具（写文件、发请求、付款）加人工审批、按最小权限授予工具、给结果标注来源[^agent-function-calling]。
- 工具已经够用但同类任务每次都要重新解释流程时，把它固化成 [Agent 技能](../concept/agent-skills.md)；加载遵循渐进披露，先只加载名称与描述，判断相关后再读正文、按需打开附件或执行脚本[^agent-skills]。
- 工具集成走向标准化时，先读 [MCP 架构与传输](../concept/mcp-architecture-and-transports.md) 了解 Host / Client / Server 角色与传输方式，再读 [MCP 安全边界](../concept/mcp-security-boundaries.md)。MCP 是**集成层而非安全层**：外部内容直接进入上下文，提示注入无法靠协议解决，只能在宿主侧把结果当数据、对高危工具加审批；第三方 server 是可执行代码的依赖，需要来源审查与版本锁定[^mcp-87]。接入前按 [MCP Server 接入检查清单](../procedure/mcp-server-adoption-checklist.md) 逐项核对。原始资料见 [MCP（Model Context Protocol）：架构、传输与安全](../source/agent-mcp.md)。
- 落地节奏上，先从 3–5 个高频工具做起，把描述和错误码打磨好再扩量；给每次调用打日志（入参、出参摘要、耗时、是否重试）；危险操作一律「先预览后确认」[^agent-function-calling]。

[^agent-function-calling]: 51-agent-function-calling.md，《函数调用与工具使用》
[^agent-mcp]: 52-agent-mcp.md，《MCP（Model Context Protocol）：架构、传输与安全》
[^agent-skills]: 53-agent-skills.md，《Agent Skills：把流程与知识打包成可复用技能》
[^structured-output-schema]: 68-app-structured-outputs.md，《结构化输出与 schema 约束》
[^mcp-87]: 87-entity-mcp.md，《Model Context Protocol（MCP）》
