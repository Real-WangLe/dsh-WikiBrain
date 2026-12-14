---
type: Concept
title: LLM 应用的 trace 与 span 结构
description: 一次请求由请求入口、查询改写、检索、重排、每次模型调用、工具调用与后处理等 span 组成，各记时间、输入输出摘要、token 用量、模型版本与状态码；父子关系必须记对才能回放因果，并建议用 OpenTelemetry 与生成式 AI 语义约定承载。
tags:
  - 可观测性
  - 追踪
  - trace
  - span
  - OpenTelemetry
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:50:05+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:56:46+08:00
x-wiki-brain-content-hash: sha256:ed7505172bf1e7d574d48c71eb6898e37e48192d7dee82c5f63ed1aa7fadd52c
sources:
  - id: llm-app-obs
    resource: /raw/70-app-observability.md
    title: 70-app-observability.md
---

# LLM 应用的 trace 与 span 结构

## 现象

一个 LLM 应用的请求往往横跨检索、多次模型调用、若干工具调用；没有追踪（tracing），线上问题只能靠用户截图复现[^llm-app-obs]。

一次请求即一条 trace，由若干 span 组成：请求入口、查询改写、检索、重排、每次模型调用、每次工具调用、后处理[^llm-app-obs]。

每个 span 应记录的信息包含：开始与结束时间、输入输出摘要、token 用量、模型名与版本、状态码[^llm-app-obs]。

## 可能原因

追踪数据「记了但用不了」，常见于以下结构性问题：

1. 父子关系没记对。某次模型调用挂在哪个检索之后、某个工具调用由哪次模型输出触发，这些关系只有记对，回放时才看得出因果，否则只是一堆时间戳[^llm-app-obs]。
2. 用了单一厂商的 SDK 承载。原文建议用 OpenTelemetry 这类通用标准承载，并按语义约定扩展生成式 AI 的属性，避免被单一厂商的 SDK 锁死[^llm-app-obs]。
3. 采样与脱敏放到落盘之后。原文要求采样与脱敏在采集端完成；等到日志落盘再清洗，敏感内容往往已经扩散出去了[^llm-app-obs]。

## 排查入口

- 先看这份资料的完整摘要与覆盖范围：[可观测性：日志、追踪与成本归因](../source/llm-app-observability.md)。
- 由 span 汇总出的延迟、错误率与 token 指标口径见：[LLM 应用可观测性的关键指标](../concept/llm-app-observability-metrics.md)。
- span 中携带的用户内容如何脱敏与保留见：[日志隐私与保留](../concept/log-privacy-and-retention.md)。

[^llm-app-obs]: 70-app-observability.md，「trace 结构」一节
