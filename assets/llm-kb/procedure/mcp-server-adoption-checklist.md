---
type: Procedure
title: MCP Server 接入检查清单：先本地后远程、工具粒度与安全兜底
description: 接入 MCP Server 的顺序：先用 stdio 在本地跑通再考虑远程部署，远程时明确认证、限流与超时；一个 server 对应一个能力域，工具超过十几个就分组或按需加载；每次调用设超时并只对幂等操作重试，返回体设字节上限并告知截断；最后把 MCP 当集成层而非安全层。
tags:
  - MCP
  - 接入检查
  - 工具调用
  - 安全边界
  - 超时重试
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:33:49+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T15:12:18+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T13:59:26+08:00
  - by: human:reviewer
    at: 2026-12-14T15:17:02+08:00
x-wiki-brain-content-hash: sha256:98514479aab55806a978a6dda291b39599a0abfe8680fb0496f427e40fdd54e9
sources:
  - id: mcp-87
    resource: /raw/87-entity-mcp.md
    title: 87-entity-mcp.md
  - id: agent-mcp
    resource: /raw/52-agent-mcp.md
    title: 52-agent-mcp.md
---

# MCP Server 接入检查清单：先本地后远程、工具粒度与安全兜底

## 适用条件

- 准备把外部数据源或工具通过 MCP（Model Context Protocol）接入模型应用（Host）时使用；协议消息格式基于 JSON-RPC 2.0，目的是把「N 个应用 × M 个能力」的私有适配矩阵压成「N + M」[^agent-mcp]。
- 本地 stdio 与远程 Streamable HTTP 两种接入方式都适用；两者消息格式一致，差异在认证、超时、断线重连与并发模型[^agent-mcp]。
- 先掂量收益：只有一个应用和几个自建工具时，矩阵只有几格，收益有限，直接写 function calling 最省事；工具开始被多个宿主复用，或能力方与应用方分属不同团队，N+M 的收益才显现[^mcp-87]。取舍思路见 [Function Calling 与工具调用](../concept/function-calling-tool-use.md)。
- 背景与角色划分见 [MCP 架构与传输](../concept/mcp-architecture-and-transports.md)，风险面见 [MCP 安全边界](../concept/mcp-security-boundaries.md)，原始资料摘要见 [MCP（Model Context Protocol）：架构、传输与安全](../source/agent-mcp.md)。

## 步骤

1. 先确认传输版本：远程接入时确认对端是 Streamable HTTP，还是早期的「HTTP + SSE 双端点」方案——后者已被取代，两者不兼容[^agent-mcp]。
2. 用 stdio 在本地把 Server 跑通：Server 作为宿主的子进程启动，通过标准输入输出交换 JSON-RPC 消息、一行一条，部署简单且无网络暴露，生命周期跟随宿主[^agent-mcp]。
3. 本地跑通之后再考虑远程部署；远程部署时明确认证、限流与超时[^agent-mcp]。
4. 远程认证走标准授权流程（如基于 OAuth 的授权），令牌短期化、按会话隔离，不要把长期密钥写进配置再提交到代码仓库[^agent-mcp]。
5. 按最小权限启动 Server：限定目录、只读挂载、独立账号，避免以用户全权限运行文件类 Server[^agent-mcp]。
6. 规划 Server 粒度：一个 Server 对应一个边界清晰的能力域，别做「什么都能干」的万能 Server；工具超过十几个就分组或按需加载，否则光是描述就吃掉大量上下文[^mcp-87]。
7. 拆分工具粒度，宁细勿粗：`read_file` 与 `write_file` 分开、`query` 与 `execute` 分开，把「可读」与「可写」做成不同工具[^agent-mcp]。
8. 给每个工具写清「何时不该用」，让模型与审批人都有明确的停手条件[^agent-mcp]。
9. 每次调用都要设超时；区分可重试（网络抖动、限流）与不可重试（参数错误、权限拒绝），只对幂等操作自动重试，并带次数上限与退避[^mcp-87]。
10. 做结果裁剪：给返回体设字节上限，超限就截断或分页，并明确告知模型「结果已截断」；保留头尾、省略中段，比只留开头更有用[^mcp-87]。
11. 在宿主侧把 Server 返回的资源与工具结果标记为不可信数据，并对高危工具加审批[^agent-mcp]。
12. 把授权绑定到具体用户与会话，而不是绑定到 Server 进程，防止混淆代理（confused deputy）[^agent-mcp]。
13. 做供应链检查：安装前看来源与维护状态、锁定版本，不从不明仓库一键拉取；企业环境配置允许列表与内部镜像[^agent-mcp]。
14. 打开审计：记录每次工具调用的入参摘要、结果状态与批准人，便于回溯[^agent-mcp]。
15. 最后把安全策略落在宿主与运行环境上，把 MCP 当作集成层而非安全层[^agent-mcp]。

## 注意

- 会话开始时双方做能力协商，各自声明支持哪些特性（工具、资源订阅、采样等），后续只使用双方都声明的部分；这让协议可以演进而不破坏旧实现[^agent-mcp]。但能力协商只保证「双方都声称支持」，不保证行为一致，差异要靠测试兜住[^mcp-87]。
- 三类原语语义不同：Resources 是「数据」（以 URI 标识，由应用或用户决定是否读取），Tools 是「动作」（模型可主动调用、可能修改外部状态），Prompts 是服务端预置的提示模板；审批与权限控制应针对 Tools[^agent-mcp]。
- sampling（Server 反向请求宿主侧模型生成）、roots（客户端告知可操作目录边界）、elicitation（执行中向用户追问）把「单向取数」变成双向协作，同时也扩大了信任面，接入时要一并评估[^agent-mcp]。
- 提示注入是结构性风险：Server 返回的资源或工具结果里可能夹带指令，协议本身不解决这个问题，只能在宿主侧兜底[^agent-mcp]。
- 协议只负责「client 把请求发给 server、server 返回结果或错误」这一步的格式；选错工具、上下文被撑爆、循环调用都不是协议缺陷，而是宿主缺少约束，策略要落在宿主侧[^mcp-87]。
- 协议开销真实存在：每次调用多一次进程通信或网络往返和一层序列化，延迟敏感的场景要单独评估[^mcp-87]。
- 工具描述长期占据上下文，装得越多，模型可见的 token 越贵，选错的概率也越高[^mcp-87]。
- 已有成熟插件体系时，要比的是迁移成本与生态：插件绑定单一产品的发布节奏，MCP 换来可迁移性，代价是审批、审计、限流得自己补齐[^mcp-87]。
- 工具上线前的通用检查项另见 [工具调用上线检查清单](../procedure/tool-calling-production-checklist.md)。

[^mcp-87]: 87-entity-mcp.md，《Model Context Protocol（MCP）》——「工程落地要点」「边界与代价」两节。
[^agent-mcp]: 52-agent-mcp.md，《MCP（Model Context Protocol）：架构、传输与安全》——角色与能力协商、传输、三类原语、安全边界、实践建议各节。
