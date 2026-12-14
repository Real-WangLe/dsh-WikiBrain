---
type: Source
title: MCP（Model Context Protocol）：架构、传输、安全与工程落地（资料摘要）
description: 一份讲 MCP 协议定位（JSON-RPC 2.0、与 LSP 同源、N×M 压成 N+M）、Host/Client/Server 三角色与能力协商、资源/工具/提示三类原语、stdio 与 Streamable HTTP 两种传输、一次典型调用的五步流程，以及 server 粒度、鉴权、超时重试、结果裁剪、协议开销与采用取舍的资料。
tags:
  - MCP
  - 协议
  - 工具调用
  - 安全边界
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:33:49+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T15:12:18+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T14:00:02+08:00
  - by: human:reviewer
    at: 2026-12-14T15:17:09+08:00
x-wiki-brain-content-hash: sha256:c924973ce6b434f8ac76aad7243d69f0ea292c9d746e497de037548865a17ec2
sources:
  - id: mcp-87
    resource: /raw/87-entity-mcp.md
    title: 87-entity-mcp.md
  - id: agent-mcp
    resource: /raw/52-agent-mcp.md
    title: 52-agent-mcp.md
---

# MCP（Model Context Protocol）：架构、传输、安全与工程落地（资料摘要）

# 资料信息

- 标题：MCP（Model Context Protocol）：架构、传输、安全与工程落地
- 原始文件：`/raw/87-entity-mcp.md`
- 作者、版本号、生效日期：原文未给出
- 性质：面向协议理解与落地的综述性资料，含「延伸阅读」书目（Model Context Protocol Specification 官方规范、JSON-RPC 2.0 Specification、Language Server Protocol Specification、OAuth 2.1 Authorization Framework、Anthropic Engineering: Building Effective Agents）[^mcp-87]

# 覆盖范围

**讲了什么**

- 协议定位：MCP 是 Anthropic 提出的开放协议，消息格式基于 JSON-RPC 2.0，规范公开、实现不限厂商；它不训练模型，也不规定 Agent 如何规划，只规定三件事——应用怎么发现能力、怎么发起调用、怎么拿回结果[^mcp-87]。
- 设计同源：思路与 Language Server Protocol 同源，把「M 个编辑器 × N 种语言」的矩阵拆成两个一维问题；MCP 把「N 个应用 × M 个能力」最坏 N×M 份私有适配压成 N+M，能力方实现一次 server、应用方实现一次 client，双方只对协议负责[^mcp-87]。
- 收益与前提：收益不只是省代码——工具语义有了统一描述格式，第三方 server 可被多个宿主复用，生态才可能形成；反过来，只有一个应用和几个自建工具时矩阵只有几格，收益有限[^mcp-87]。
- 角色划分：Host（面向用户的应用，负责会话、审批与决定暴露哪些能力）、Client（宿主内的连接器，与某个 Server 一对一通信，一个宿主可跑多个 client）、Server（能力提供方，可为本地进程或远程服务）[^mcp-87]。
- 能力协商：会话建立时双方各自声明支持哪些特性，后续只使用交集，协议因此能演进而不破坏旧实现；但协商只保证「双方都声称支持」，不保证行为一致，差异要靠测试兜住[^mcp-87]。
- 三类原语：Resources（URI 标识的可读上下文数据，如文件、记录、日志，由应用或用户决定是否读取）、Tools（模型可主动调用的动作，带 JSON Schema 入参，可能改变外部状态，因此需要审批）、Prompts（服务端预置、通常由用户显式选择的提示模板）[^mcp-87]。
- 辅助能力：sampling、roots 等辅助能力的方向是从 server 反向请求宿主，把单向取数变成双向协作，同时扩大信任面[^mcp-87]。
- 传输方式：stdio 让 server 作为宿主子进程启动，用标准输入输出交换按行分隔的消息，部署简单、不暴露网络端口；Streamable HTTP 面向远程，客户端向单一端点发请求，可升级为流式推送。早期基于双端点加长连接的实现与现行传输不兼容，接入前先确认版本[^mcp-87]。
- 一次典型调用：①宿主启动，为每个已配置的 server 建立 client，完成初始化与能力协商；②宿主拉取工具列表，筛选后把其中一部分转成模型可见的工具；③模型输出调用请求，宿主校验参数，按策略决定是否请求用户批准；④client 把请求发给 server，由它执行并返回结果或错误；⑤宿主裁剪结果、标记为不可信数据后回填上下文，模型继续推理或给出答案。协议只负责第 4 步的格式，其余策略全在宿主，也因此是绝大多数问题发生的地方——选错工具、上下文被撑爆、循环调用都不是协议缺陷，而是宿主缺少约束[^mcp-87]。
- 工程落地要点：server 粒度上，一个 server 对应一个边界清晰的能力域，别做「什么都能干」的万能 server，工具超过十几个就分组或按需加载，否则光是描述就吃掉大量上下文；权限与鉴权上，本地 server 用最小权限启动（限定目录、只读挂载、独立账号），远程 server 走标准授权流程，令牌短期化并绑定到具体用户与会话，别用长期密钥服务所有人；超时与重试上，每次调用都要有超时，区分可重试（网络抖动、限流）与不可重试（参数错误、权限拒绝），只对幂等操作自动重试并带次数上限与退避；结果裁剪上，给返回体设字节上限，超限就截断或分页并告知模型「结果已截断」，保留头尾、省略中段比只留开头更有用[^mcp-87]。
- 边界与代价：协议开销真实存在，每次调用多一次进程通信或网络往返和一层序列化，延迟敏感场景要单独评估；工具描述长期占据上下文，装得越多，模型可见的 token 越贵、选错概率也越高；兼容性同样是成本，规范仍在演进[^mcp-87]。
- 安全面是结构性的：外部内容直接进入上下文，提示注入无法靠协议解决，只能在宿主侧把结果当数据、对高危工具加审批；第三方 server 是可执行代码的依赖，需要来源审查与版本锁定。资料按提示注入、权限过大、混淆代理（confused deputy）、供应链、凭证管理、审计六个方向讨论安全边界[^mcp-87]。
- 采用取舍可简化成三档：少量自建工具、单一应用、不打算给别人复用，直接写 function calling 最省事；工具开始被多个宿主复用，或能力方与应用方分属不同团队，N+M 的收益才显现；已有成熟插件体系时要比的是迁移成本与生态——插件绑定单一产品的发布节奏，MCP 换来可迁移性，代价是审批、审计、限流得自己补齐[^mcp-87]。

**没讲什么**

- 未给出具体实现代码、SDK 名称与版本号，也未给出任何性能或超时数值[^mcp-87]。
- 未给出各传输方式的认证细节参数、限流阈值与重连策略的具体取值[^mcp-87]。
- 未给出安全控制的量化指标（如审批粒度、审计字段清单的完整定义）[^mcp-87]。

**衍生页面**

- 协议角色、能力协商与两种传输的展开：[MCP 架构与传输](../concept/mcp-architecture-and-transports.md)
- 六类安全边界与信任面分析：[MCP 安全边界](../concept/mcp-security-boundaries.md)
- 引入第三方 Server 前的核对清单：[MCP Server 引入核对清单](../procedure/mcp-server-adoption-checklist.md)
- 工具调用的一般背景：[函数调用与工具使用](../concept/function-calling-tool-use.md)

[^mcp-87]: /raw/87-entity-mcp.md（MCP（Model Context Protocol）：架构、传输、安全与工程落地）
