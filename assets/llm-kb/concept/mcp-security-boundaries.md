---
type: Concept
title: MCP 的安全边界：提示注入、权限与混淆代理
description: MCP 把外部内容直接送进模型上下文，风险是结构性的：提示注入、权限过大、混淆代理、第三方 Server 供应链、远程凭证管理与审计缺失；协议本身不解决，安全策略必须落在宿主与运行环境上，包括把结果当不可信数据、高危工具审批、短期令牌绑定用户与会话、来源审查与版本锁定。
tags:
  - MCP
  - 安全
  - 提示注入
  - 权限
  - 混淆代理
  - 供应链
  - 审计
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:33:49+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T15:12:18+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T13:57:01+08:00
  - by: human:reviewer
    at: 2026-12-14T15:16:40+08:00
x-wiki-brain-content-hash: sha256:2b2cb16da4f63195f5da030f962cf060e401c3cd0a88cbea657145365fc30189
sources:
  - id: mcp-87
    resource: /raw/87-entity-mcp.md
    title: 87-entity-mcp.md
  - id: agent-mcp
    resource: /raw/52-agent-mcp.md
    title: 52-agent-mcp.md
---

# MCP 的安全边界：提示注入、权限与混淆代理

MCP（Model Context Protocol）是一套让模型应用与外部数据源、工具之间标准化对接的协议，消息格式基于 JSON-RPC 2.0[^agent-mcp]。它把「N 个应用 × M 个能力」的适配矩阵压成「N + M」，代价是把外部内容直接送进模型上下文——因此风险是结构性的，协议本身并不解决[^agent-mcp]。它的定位是集成层，设计思路与 Language Server Protocol 同源，更像一个接口标准而不是安全机制[^mcp-87]。

# 现象

- Server 返回的资源或工具结果里夹带指令，模型把不可信数据当成用户意图执行[^agent-mcp]。
- 一个文件类 Server 以用户全权限运行，等于把整个家目录交给模型[^agent-mcp]。
- Server 用自己更高的权限替模型执行操作，用户却没意识到（混淆代理）[^agent-mcp]。
- 第三方 Server 被当作普通依赖一键拉取，而它其实是可直接执行代码的依赖[^agent-mcp]。
- 远程 Server 的长期密钥被写进配置并提交到代码仓库[^agent-mcp]。
- 出事之后无法回溯：没有记录每次工具调用的入参摘要、结果状态与批准人[^agent-mcp]。
- 宿主没有校验参数、也没有按策略请求用户批准，模型直接触发高危动作[^mcp-87]。
- 返回体没有字节上限，一次超长结果就把上下文撑爆；工具描述本身长期占据上下文，装得越多越贵、选错概率也越高[^mcp-87]。

# 可能原因

## 提示注入

Server 返回的资源或工具结果里可能夹带指令。协议本身不解决这个问题，必须在宿主侧把结果标记为不可信数据，并对高危工具加审批[^agent-mcp]。这一模式与通用的越狱/提示注入问题同源，参见 [越狱与提示注入](../concept/jailbreak-and-prompt-injection.md)。

## 权限过大

一个文件类 Server 若以用户全权限运行，等于把整个家目录交给模型。应按最小权限启动（限定目录、只读挂载、独立账号），并把「可读」与「可写」拆成不同工具[^agent-mcp]。通用的权限与沙箱做法见 [Agent 权限与沙箱](../concept/agent-permissions-and-sandbox.md)。

## 混淆代理（confused deputy）

Server 用自己更高的权限替模型执行操作，用户却没意识到。需要把授权绑定到具体用户与会话，而不是绑定到 Server 进程[^agent-mcp]。

## 供应链

第三方 Server 是可直接执行代码的依赖。安装前看来源与维护状态，锁定版本，避免从不明仓库一键拉取；企业环境应有允许列表与内部镜像[^agent-mcp]。

## 凭证管理

远程 Server 的认证宜走标准授权流程（如基于 OAuth 的授权），令牌短期化、按会话隔离，不要把长期密钥写进配置再提交到代码仓库[^agent-mcp]。原文提到的 OAuth 2.1 在成文时仍为草案[^agent-mcp]。

## 审计缺失

需要记录每次工具调用的入参摘要、结果状态与批准人，出问题时才能回溯[^agent-mcp]。

## 信任面被辅助能力放大

sampling 允许 Server 反过来请求宿主侧的模型做一次生成，roots 让客户端告知 Server 可操作的目录边界，elicitation 允许 Server 在执行中向用户追问补充信息；这几个特性把「单向取数」变成双向协作，同时也扩大了信任面[^agent-mcp]。

## 宿主策略缺位

协议只负责「client 把请求发给 server、server 返回结果或错误」这一步的格式，其余步骤——选哪些工具给模型、校验参数、是否请求用户批准、裁剪结果、标记为不可信数据后回填上下文——策略全在宿主，也因此是绝大多数问题发生的地方：选错工具、上下文被撑爆、循环调用都不是协议缺陷，是宿主缺少约束[^mcp-87]。

# 排查入口

1. 先确认角色划分与传输方式：Host 负责发起会话、决定把哪些能力暴露给模型、执行审批；Client 与某个 Server 维持一对一会话；Server 暴露资源、工具、提示[^agent-mcp]。传输上 stdio 无网络暴露、生命周期跟随宿主，Streamable HTTP 面向远程，差异在于认证、超时、断线重连与并发模型[^agent-mcp]。详见 [MCP 的架构与传输方式](../concept/mcp-architecture-and-transports.md)。
2. 区分原语语义：Resources 是「数据」不是「动作」，Tools 是「动作」因此需要审批与权限控制，Prompts 通常由用户显式选择[^agent-mcp]。审批与权限控制应加在 Tools 一侧。
3. 按最小权限重配 Server：限定目录、只读挂载、独立账号，工具粒度宁细勿粗——`read_file` 与 `write_file` 分开、`query` 与 `execute` 分开，并给每个工具写清「何时不该用」[^agent-mcp]。
4. 把授权绑定到具体用户与会话，而不是绑定到 Server 进程，以消除混淆代理[^agent-mcp]。
5. 远程部署时明确认证、限流与超时；建议先用 stdio 在本地把 Server 跑通，再考虑远程部署[^agent-mcp]。
6. 引入第三方 Server 前走一遍准入检查，见 [MCP Server 引入检查清单](../procedure/mcp-server-adoption-checklist.md)。
7. 控制 Server 粒度：一个 Server 对应一个边界清晰的能力域，别做「什么都能干」的万能 Server；工具超过十几个就分组或按需加载，否则光是描述就吃掉大量上下文[^mcp-87]。
8. 每次调用都要有超时；区分可重试（网络抖动、限流）与不可重试（参数错误、权限拒绝），只对幂等操作自动重试，并带次数上限与退避[^mcp-87]。
9. 给返回体设字节上限，超限就截断或分页，并告知模型「结果已截断」；保留头尾、省略中段，比只留开头更有用[^mcp-87]。
10. 接入前确认规范版本：早期基于双端点加长连接的实现与现行传输不兼容；能力协商只保证「双方都声称支持」，不保证行为一致，差异要靠测试兜住[^mcp-87]。
11. 评估协议开销：每次调用多一次进程通信或网络往返和一层序列化，延迟敏感的场景要单独评估[^mcp-87]。
12. 最后确认定位：把 MCP 当作**集成层**而非安全层——安全策略要落在宿主与运行环境上[^agent-mcp]。

# 取舍

是否引入 MCP 本身也是安全决策的一部分，可简化成三档：少量自建工具、单一应用、不打算给别人复用，直接写 function calling 最省事；工具开始被多个宿主复用，或能力方与应用方分属不同团队，N+M 的收益才显现；已有成熟插件体系时，要比的是迁移成本与生态——插件绑定单一产品的发布节奏，MCP 换来可迁移性，代价是审批、审计、限流得自己补齐[^mcp-87]。

原始资料摘要见 [MCP：架构、传输与安全](../source/agent-mcp.md)。

[^mcp-87]: 87-entity-mcp.md，《Model Context Protocol（MCP）》——「一次典型调用」「工程落地要点」「边界与代价」各节。
[^agent-mcp]: 52-agent-mcp.md，《MCP（Model Context Protocol）：架构、传输与安全》——「角色与能力协商」「传输」「三类原语」「安全边界」「实践建议」各节。
