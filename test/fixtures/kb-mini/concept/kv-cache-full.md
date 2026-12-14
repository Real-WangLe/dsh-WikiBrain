---
type: Concept
title: 显存打满
description: 分页 KV 缓存保护动作后拒绝推理输出的故障模式。
tags:
  - 推理
  - 故障模式
status: stable
generated:
  by: agent:wiki-brain/deepseek-v4.1-flash
  at: 2026-12-01T10:00:00+08:00
verified:
  by: agent:wiki-brain/deepseek-v4.1-flash
  at: 2026-12-02T11:00:00+08:00
x-wiki-brain-content-hash: sha256:afc7fa3fff8795a8629fad6d5cbbf18992578d9da6f8981acf7a1fcd492732d4
sources:
  - id: serving-notes
    resource: /raw/serving-notes.md
    title: 推理服务运维说明（示例）
---

# 现象

控制台显示显存打满，推理并发档位无效。[^serving-notes]

# 可能原因

KV 缓存过温、缓存命中率偏差超限、MemQuota 未重启。[^serving-notes]

# 排查入口

按[显存打满排查流程](../procedure/sop-oom.md)逐项检查。

[^serving-notes]: 推理服务运维说明（示例）第 4 章 3.2
