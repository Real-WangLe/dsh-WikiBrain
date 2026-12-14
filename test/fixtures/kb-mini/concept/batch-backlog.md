---
type: Concept
title: 批处理队列水位异常
description: 批处理队列水位建立不足或未恢复的故障模式。
tags:
  - 批处理
  - 故障模式
status: stable
generated:
  by: agent:wiki-brain/deepseek-v4.1-flash
  at: 2026-12-01T10:00:00+08:00
verified:
  by: human:demo
  at: 2026-12-06T09:00:00+08:00
x-wiki-brain-content-hash: sha256:ec2438880dd36a6936ef66c8784762bb2d2f0dfddf41c8b761f6a6c4362ee3cd
sources:
  - id: batch-notes
    resource: /raw/batch-notes.md
    title: 批处理运维说明（示例）
---

# 现象

批处理队列水位低于示例阈值，或批处理后未恢复。[^batch-notes]

# 可能原因

Runner 输出异常、队列泄漏、待处理队列未恢复。[^batch-notes]

# 排查入口

按[批处理队列积压排查流程](../procedure/sop-backlog.md)逐项检查。

[^batch-notes]: 批处理运维说明（示例）第 3 章
