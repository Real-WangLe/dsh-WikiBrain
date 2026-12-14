---
type: Procedure
title: SOP-推理-01 显存打满排查
description: 显存打满的示例排查流程：读错误码、查散热、核对命中率、查 MemQuota。
tags:
  - 推理
  - 排障
status: stable
generated:
  by: agent:wiki-brain/deepseek-v4.1-flash
  at: 2026-12-01T10:00:00+08:00
verified:
  by: human:demo
  at: 2026-12-06T09:00:00+08:00
x-wiki-brain-content-hash: sha256:18225e16058bb52216954e3d694ca7a8a08ccbb799ce1bd0dea68b253917c0ef
sources:
  - id: serving-notes
    resource: /raw/serving-notes.md
    title: 推理服务运维说明（示例）
x-wiki-brain-conflicts:
  - with: /case/incident-2026-0101.md
    topic: 复位后是否需要重新自检
    claim: 复位后必须重新自检，确认推理服务恢复后才能上线。
    theirs: 复位后未自检直接上线，当次未复发。
    detected_at: 2026-11-28T10:00:00+08:00
---

# 适用条件

服务出现显存打满，控制台有对应错误码。[^serving-notes]

# 步骤

1. 记录错误码、并发档位、耗时与时间。[^serving-notes]
2. 检查分页 KV 缓存散热单元温度与日志管道。
3. 核对缓存命中率与缓存命中率偏差。

# 注意

复位前先导出事件日志；复位后必须重新自检。处置记录见[案例 2026-0101](../case/incident-2026-0101.md)，相关部件见[分页 KV 缓存](../entity/paged-kv.md)。

[^serving-notes]: 推理服务运维说明（示例）第 4 章 3.2
