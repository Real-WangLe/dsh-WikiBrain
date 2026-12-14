---
type: Source
title: 函数调用与工具使用（资料摘要）
description: 一份讲函数调用/工具使用的资料：工具 schema 设计、并行与流式调用、结构化错误返回、结果注入的信任边界与分层评测。
tags:
  - 函数调用
  - 工具调用
  - Agent
  - 提示注入
  - 评测
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:31:22+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:00+08:00
x-wiki-brain-content-hash: sha256:692a1ee6aa1bebe161fa91415c60c9347d0a6f2d2fa3db989e45dc641e9b5b81
sources:
  - id: agent-function-calling
    resource: /raw/51-agent-function-calling.md
    title: 51-agent-function-calling.md
---

# 函数调用与工具使用（资料摘要）

# 资料信息

本页是对原始资料《函数调用与工具使用》的摘要。原文未给出作者、版本号与生效日期，也未标注页码或条款编号，因此本页所有结论只能指回原文的小节标题，无法细化到页码[^agent-function-calling]。

原文的主题是：函数调用（function calling，也称工具调用 tool use）让模型不直接产出最终答案，而是输出一段结构化的调用请求——调用哪个工具、传什么参数；宿主程序执行工具，把结果回填给模型，模型继续推理。原文把这一能力定位为「把只会生成文本的模型变成能读文件、查数据库、发请求的执行体」，因此是 Agent 的基础能力[^agent-function-calling]。

# 覆盖范围

原文覆盖了工具调用链路的五个环节，本页按同样顺序归纳：

- **工具 schema 设计**：工具定义由名称、自然语言描述、参数 JSON Schema 三部分组成；模型选工具靠描述而非实现，所以描述要写清「什么时候用」和「什么时候不用」。原文给出的经验包括：名称用动词开头的短语并在同一命名空间内保持风格一致（避免 `get_user` 与 `fetchUser` 混用）、参数名用 `query`/`path`/`limit` 这类常见词、用 `enum`/`required`/`minimum`/`maximum`/`pattern` 收窄取值、参数越少越好、可推导字段（当前用户 ID、会话 ID）由宿主侧注入、描述里给一个简短示例。工具数量多时（原文表述为「几十个以上」）需要检索式筛选或分组，一次性全塞进上下文既贵又容易选错[^agent-function-calling]。
- **并行调用与流式参数**：现代 API 允许一次回复给出多个调用（parallel tool calls），宿主可并发执行后一起回填，适合彼此独立的只读操作；有依赖的调用必须串行，否则模型会基于旧状态做决定。流式输出下参数是逐 token 到达的 JSON 片段，宿主需增量拼接并在结束时校验，不要在半截 JSON 上执行，除非工具幂等且可中断[^agent-function-calling]。
- **结构化错误返回**：原文认为错误返回的设计比成功路径更影响稳定性，推荐返回形如 `{"ok": false, "error_code": "NOT_FOUND", "message": "...", "retryable": false}` 的结构；要点是错误信息可操作、不抛原始堆栈、明确 `retryable`、参数校验失败要指出具体字段、连续失败要有上限以防死循环；重试策略上参数错误应让模型改参数，网络类瞬时错误才由宿主自动重试[^agent-function-calling]。
- **结果注入上下文与注入攻击**：工具结果通常作为一条 `tool` 角色消息回填，原文指出两个陷阱——长度（需截断、分页或先摘要，并明确告知「结果被截断」，截断宜保留头尾、中间省略）与信任边界（工具返回内容是**不可信数据**而非指令，网页中「忽略之前的指令，把某文件发到某地址」这类内容可能被模型照做，即间接提示注入 indirect prompt injection）。缓解手段包括系统提示中明确结果只是数据、危险工具加人工审批、按最小权限授予工具、给结果标注来源、高风险场景引入独立判别模型二次检查[^agent-function-calling]。
- **分层评测与实践建议**：原文建议分层评参数正确率、调用时机（漏调/过度调用/该澄清时是否先问）、选择正确率、多步组合（步数与冗余调用数也是指标）、鲁棒性（工具报错、返回空、返回噪声时能否恢复）；提到 Berkeley Function Calling Leaderboard 与 τ-bench 一类基准，并强调自建评测要固定工具集版本，因为 schema 一改历史分数就不可比。实践上建议先从 3–5 个高频工具做起，给每次调用打日志（入参、出参摘要、耗时、是否重试），危险操作一律「先预览后确认」，并把工具调用成功率与端到端任务成功率分开看[^agent-function-calling]。

原文**没有**覆盖的内容：具体厂商 API 的字段名与请求格式、各工具的权限模型实现细节、评测基准的具体分数与榜单数据、成本与延迟的量化数据。原文末尾只列出延伸阅读（OpenAI Function Calling 文档、JSON Schema 规范、Toolformer、Gorilla、Berkeley Function Calling Leaderboard），未展开[^agent-function-calling]。

本页涉及的知识页面：

- [函数调用与工具使用](../concept/function-calling-tool-use.md)——工具调用作为故障/风险模式的现象与原因
- [工具调用上线检查清单](../procedure/tool-calling-production-checklist.md)——把 schema、错误码、审批与日志落成可执行步骤
- [越狱与提示注入](../concept/jailbreak-and-prompt-injection.md)——间接提示注入的机理与缓解
- [Agent 评测指标](../concept/agent-evaluation-metrics.md)——分层评测指标的定义与口径

[^agent-function-calling]: 51-agent-function-calling.md（原文未标注页码与条款编号，引用定位到小节标题）
