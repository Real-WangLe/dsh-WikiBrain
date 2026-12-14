---
type: Source
title: LLM 应用可观测性：追踪、指标、成本归因与隐私（资料摘要）
description: 一份讲 LLM 应用如何用 trace/span 追踪跨检索与多模型调用的请求、按分位数与错误类型看指标、按功能/租户/模型做成本归因，并处理脱敏与保留期的资料。
tags:
  - 可观测性
  - 追踪
  - 成本归因
  - 隐私
  - LLM 应用
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:50:05+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:40+08:00
x-wiki-brain-content-hash: sha256:c9dd3568278af9c25c38261ded1cc93aec26f8925bf6f534554e70fae1e11fec
sources:
  - id: llm-app-obs
    resource: /raw/70-app-observability.md
    title: 70-app-observability.md
---

# LLM 应用可观测性：追踪、指标、成本归因与隐私（资料摘要）

# 资料信息

- 标题：可观测性：日志、追踪与成本归因[^llm-app-obs]
- 文件：`/raw/70-app-observability.md`[^llm-app-obs]
- 版本、作者、生效日期：原文未给出[^llm-app-obs]
- 延伸阅读列出的外部材料：OpenTelemetry 官方规范与生成式 AI 语义约定、OpenInference 追踪规范、OpenLLMetry 项目文档、OWASP Top 10 for LLM Applications[^llm-app-obs]

# 覆盖范围

这份资料讲的是：LLM 应用的请求往往横跨检索、多次模型调用与若干工具调用，缺少追踪时线上问题只能靠用户截图复现，缺少成本归因时账单上涨也无法定位来源；可观测性是把系统从“能跑”变成“可运营”的前提[^llm-app-obs]。

讲到的内容分四块：

1. **trace 结构**：一次请求（trace）由请求入口、查询改写、检索、重排、每次模型调用、每次工具调用、后处理等 span 组成，每个 span 记录开始与结束时间、输入输出摘要、token 用量、模型名与版本、状态码；强调父子关系必须记对，否则回放时只能看到一堆时间戳而看不出因果。推荐用 OpenTelemetry 这类通用标准承载，按语义约定扩展生成式 AI 属性，避免被单一厂商 SDK 锁死；采样与脱敏应在采集端完成，而不是等日志落盘后清洗。详见 [LLM 应用追踪（trace/span）](../concept/llm-app-tracing.md)[^llm-app-obs]。
2. **关键指标**：延迟用分位数而非均值（P50 反映体感，P95/P99 反映尾部，长尾通常来自超长上下文、重试或工具超时）；错误率按超时、限流、解析失败、内容拦截、工具异常分开统计；token 用量分输入与输出、缓存命中与未命中；另加空召回率、引用率、拒答率等质量指标；指标要配判定口径与告警阈值，告警宁少勿多，先只对“错误率突增”与“P99 超时”报警。详见 [LLM 应用可观测性指标](../concept/llm-app-observability-metrics.md)[^llm-app-obs]。
3. **成本归因**：至少按功能（哪个页面或接口）、按租户（谁在用）、按模型（贵的模型被用在哪里）三个维度；做法是在请求入口打标签并随调用链透传到每次模型调用，再按标签聚合；标签要少而稳定，过多时先合并成少量业务域，细粒度字段留在明细表。归因能暴露把大模型用在分类/路由这类小任务上、历史对话无上限累积、检索塞入过多低质片段等浪费。详见 [LLM 应用成本归因](../concept/llm-app-cost-attribution.md)[^llm-app-obs]。
4. **隐私与保留**：日志默认脱敏，不落原文提示与完整用户输入，或做哈希与掩码；确需排查时按申请临时开启并留下审批记录；保留期按合规要求设定、到期自动清理；追踪数据可能含用户内容，不能对所有工程师开放，敏感字段应单独加密存储；务实做法是“摘要入库、原文不入库”，默认只存长度、哈希、模型名与耗时，出问题时凭请求 ID 临时开启全量记录。详见 [日志隐私与保留期](../concept/log-privacy-and-retention.md)[^llm-app-obs]。

实践建议部分给出两条顺序性经验：先接标准再选自建或托管后端，顺序反了会付出迁移代价；采样策略分层，错误与慢请求全采、正常请求按比例采；并给每条 trace 一个可分享的 ID，排障时直接对号，定期做成本复盘并把归因结果反馈给产品与工程两侧[^llm-app-obs]。

没有讲到的内容：具体的后端产品选型与部署形态、采样比例的推荐数值、告警阈值的具体取值、保留期的具体天数、各分位数的目标值——这些原文均未给出[^llm-app-obs]。

[^llm-app-obs]: 70-app-observability.md（`/raw/70-app-observability.md`），“可观测性：日志、追踪与成本归因”全文。
