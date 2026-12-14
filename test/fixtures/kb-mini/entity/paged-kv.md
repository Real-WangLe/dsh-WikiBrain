---
type: Entity
title: 分页 KV 缓存
description: 把请求上下文写入分页 KV 缓存、供推理阶段复用的组件，显存过载时拒绝输出。
tags:
  - 推理
  - 部件
status: stable
generated:
  by: agent:wiki-brain/deepseek-v4.1-flash
  at: 2026-12-01T10:00:00+08:00
x-wiki-brain-content-hash: sha256:e77873b2ea41a21802a263e413c9278941760e2e54822e88dc0d8db6eb3845ec
sources:
  - id: serving-notes
    resource: /raw/serving-notes.md
    title: 推理服务运维说明（示例）
---

# 作用

把请求上下文写入分页 KV 缓存，供推理阶段复用。[^serving-notes]

# 保护与限流

显存过载或请求过载时拒绝输出，并在控制台给出错误码。[^serving-notes]

# 常见关联故障

[显存打满](../concept/kv-cache-full.md)；复位步骤见[缺失的规范](../procedure/infer-missing.md)。

[^serving-notes]: 推理服务运维说明（示例）第 3 章
