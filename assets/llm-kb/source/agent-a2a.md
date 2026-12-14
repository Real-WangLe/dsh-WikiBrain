---
type: Source
title: Agent 间协议 A2A：Agent 卡、任务与治理（资料摘要）
description: 一份讲 A2A 如何用 Agent 卡描述能力、用任务状态机与流式事件委派工作，并与 MCP 分工、处理跨域身份授权审计的资料。
tags:
  - A2A
  - Agent 协议
  - MCP
  - 多 Agent
  - 治理
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:46:08+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:58+08:00
x-wiki-brain-content-hash: sha256:9bb612f1e57b73db0d1447e63efa532e907d19e4929dda321ee38149715f1604
sources:
  - id: agent-a2a
    resource: /raw/60-agent-a2a.md
    title: 60-agent-a2a.md
---

# Agent 间协议 A2A：Agent 卡、任务与治理（资料摘要）

# 资料信息

- 原文标题：Agent 间协议：A2A 与互操作标准[^agent-a2a]
- 资料性质：概念综述与标准导读，不是协议规范正文，不含规范性条款编号[^agent-a2a]
- 版本、作者、生效日期：原文未给出[^agent-a2a]
- 文中提及的相关标准：A2A（Agent2Agent）协议规范、Model Context Protocol Specification、OAuth 2.1 Authorization Framework、OpenAPI Specification、W3C Decentralized Identifiers（DID）[^agent-a2a]
- 定位：把「代理调用代理」从私有集成变成标准接口，属于多 Agent 通信方向的一种开放协议方案[^agent-a2a]

# 覆盖范围

**讲了什么**

- 能力发现：每个对外提供服务的 Agent 发布一份 Agent 卡（Agent Card），通常是 JSON 文档，放在约定路径（如域名下的 well-known 位置）；卡片内容包括身份（名称、描述、版本、提供方）、技能及其自然语言说明与示例输入、服务端点与协议绑定（JSON-RPC、HTTP 加 JSON、gRPC 等）、安全方案（如 OAuth 令牌或 API key 放在哪里）、交互模式（是否支持流式、推送通知、多轮补充输入）。调用方先取卡片、读能力，再决定是否委派[^agent-a2a]。展开见 [Agent 卡与任务生命周期](../concept/a2a-agent-card-and-task-lifecycle.md)。
- 任务模型：A2A 把一次委派建模为任务（task），状态机包含提交、工作中、需要输入、完成、失败、取消；任务 ID 由调用方生成或服务方返回，后续查询、取消、订阅都基于它，因此任务必须可持久化[^agent-a2a]。
- 流式与产物：执行过程中可回传中间消息（进度、日志摘要），不必等到结束；通过 SSE 一类单向流推送状态更新与增量产物，不适合长连接的场景改用推送通知（webhook）回调；最终交付物以产物（artifact）形式与任务状态分离，一个任务可产出多个带类型（文本、文件、结构化数据）的产物[^agent-a2a]。
- 补充输入与幂等：代理执行中需要更多信息时进入「需要输入」状态，调用方补齐后继续而不是重新开始；同一任务重复提交要能识别，避免重复执行副作用[^agent-a2a]。
- 与 MCP 的分工：MCP 解决「Agent 怎么用工具、取数据」，粒度是函数与资源，通常在同一次推理循环里完成；A2A 解决「Agent 怎么用另一个 Agent」，跨进程、跨组织，粒度是任务，可能持续几分钟到几天；两者互补，一个 Agent 可以既通过 MCP 用工具、又通过 A2A 外包子任务[^agent-a2a]。选型判断：对方是无状态能力就用 MCP，对方是有自己判断与状态的黑箱就用 A2A[^agent-a2a]。对比见 [A2A 与 MCP 的分工](../concept/a2a-vs-mcp.md)，MCP 侧细节见 [MCP 架构与传输方式](../concept/mcp-architecture-and-transports.md)。
- 治理：身份上调用方与服务方都要能证明自己是谁，常见做法是基于标准授权框架（如 OAuth 2.x）签发短期令牌，令牌里带调用方身份与授权范围，不用共享的长期密钥；授权要细到「哪个技能、哪个操作、哪些数据」并绑定到具体任务，默认拒绝、按需授予；委派链 A 委托 B、B 再委托 C 时权限不能悄悄放大，需传递受限凭证并记录完整链路；任务提交、状态变更、产物交付都要留痕，跨域场景双方各留一份便于对账；跨域时对方的能力描述不可全信，可引入签名卡片、可信注册中心、黑白名单与配额，高价值操作仍保留人工确认；同时明确哪些数据可以出域、产物是否含敏感信息[^agent-a2a]。展开见 [A2A 跨组织治理](../concept/a2a-cross-org-governance.md)。
- 实践建议：内部先用一套轻量约定把卡片、任务状态、产物格式定下来，不必等标准冻结；协议层与业务层分离；从「只读委派」（查询、汇总）开始，再开放有副作用的技能；给跨域调用设配额与超时；把「对方返回的文本」当不可信输入，与处理网页内容同等对待[^agent-a2a]。落地清单见 [A2A 采纳检查清单](../procedure/a2a-adoption-checklist.md)。
- 上位背景：这份资料是「多 Agent 通信」这一更大主题下的一种协议方案，可与其它通信方式对照阅读[^agent-a2a]，参见 [多 Agent 通信](../concept/multi-agent-communication.md)。

**没讲什么**

- 未给出 A2A 的协议版本号、字段级 schema 与具体端点路径，原文只举例「域名下的 well-known 位置」[^agent-a2a]。
- 未给出令牌有效期、配额上限、超时时长等任何具体数值[^agent-a2a]。
- 未给出多跳委派与跨协议桥接的具体实现方案，原文明确说认证细节、多跳委派、跨协议桥接仍在讨论[^agent-a2a]。
- 未给出任何厂商实现、性能数据或部署案例[^agent-a2a]。

[^agent-a2a]: 60-agent-a2a.md — Agent 间协议：A2A 与互操作标准
