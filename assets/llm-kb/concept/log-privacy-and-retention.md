---
type: Concept
title: 追踪数据的脱敏与保留策略
description: 日志默认不落原文提示与完整用户输入或做哈希掩码，确需排查时按申请临时开启并留审批记录；保留期按合规设定、到期清理，追踪数据需访问控制与敏感字段单独加密，务实做法是摘要入库、原文不入库。
tags:
  - 可观测性
  - 隐私
  - 脱敏
  - 数据保留
  - 追踪
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:50:05+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:56:49+08:00
x-wiki-brain-content-hash: sha256:73cb651786595d36ae1af6e87fb503176cb02fbb0d9912e906f5b8d37e9cf051
sources:
  - id: llm-app-obs
    resource: /raw/70-app-observability.md
    title: 70-app-observability.md
---

# 追踪数据的脱敏与保留策略

LLM 应用的追踪数据天然携带用户内容：提示词、检索片段、模型输出都可能是敏感信息。因此脱敏与保留不是上线后再补的运维动作，而是采集设计的一部分[^llm-app-obs]。

## 现象

- 日志里出现完整原文提示与完整用户输入，排查方便但泄露面随之扩大[^llm-app-obs]。
- 敏感内容已经落盘并扩散到多个下游之后才想起清洗，清理成本高且无法回收[^llm-app-obs]。
- 追踪数据对所有工程师开放，而其中包含用户内容[^llm-app-obs]。
- 历史数据无期限堆积，看不到清理动作，与合规要求脱节[^llm-app-obs]。

## 可能原因

- **脱敏位置错了**：采样与脱敏本应在采集端完成，若等到日志落盘再清洗，敏感内容往往已经扩散出去了[^llm-app-obs]。
- **默认全量记录**：默认就把原文提示与完整用户输入写进日志，而不是做哈希与掩码[^llm-app-obs]。
- **保留期缺失**：没有按合规要求设定保留期，也没有到期自动清理的机制[^llm-app-obs]。
- **访问控制与加密缺位**：追踪数据未做访问控制收紧，敏感字段未单独加密存储[^llm-app-obs]。

## 排查入口

1. 确认默认策略：日志是否默认脱敏——不落原文提示与完整用户输入，或做哈希与掩码[^llm-app-obs]。
2. 确认采集端是否承担采样与脱敏，而不是在落盘后再补救[^llm-app-obs]。
3. 确认临时开启全量记录的路径：是否需按申请开启，是否留下审批记录[^llm-app-obs]。
4. 确认保留期与清理：是否按合规要求设定，是否到期自动清理[^llm-app-obs]。
5. 确认访问控制与字段加密：追踪数据的开放范围，敏感字段是否单独加密存储[^llm-app-obs]。
6. 采用务实做法：摘要入库、原文不入库——默认只存长度、哈希、模型名与耗时，出问题时再凭请求 ID 临时开启全量记录[^llm-app-obs]。

追踪数据的采集结构与父子关系如何组织，见 [LLM 应用追踪](../concept/llm-app-tracing.md)；本页结论的原文出处见 [70-app-observability.md](../source/llm-app-observability.md)[^llm-app-obs]。

[^llm-app-obs]: 70-app-observability.md，「隐私与保留」一节
