---
type: Procedure
title: SOP-批处理-02 批处理队列积压排查
description: 批处理队列积压的示例排查流程，已过复核期限。
tags:
  - 批处理
  - 排障
status: stable
generated:
  by: agent:wiki-brain/deepseek-v4.1-flash
  at: 2026-12-01T10:00:00+08:00
verified:
  by: human:demo
  at: 2026-12-06T09:00:00+08:00
stale_after: 2026-06-01
x-wiki-brain-content-hash: sha256:3973d374249855ca86fc727e1050a8b2030ab471a2941ef140d652fbe649429f
sources:
  - id: batch-notes
    resource: /raw/batch-notes.md
    title: 批处理运维说明（示例）
---

# 适用条件

批处理队列积压，控制台有批处理提示。[^batch-notes]

# 步骤

1. 读取 Runner 错误码。[^batch-notes]
2. 检查批处理队列水位与待处理队列状态。
3. 参考[批处理队列水位异常](../concept/batch-backlog.md)与[案例 2026-0101](../case/incident-2026-0101.md)。

# 注意

本页已过复核期限，按[资料摘要](../source/batch-notes.md)核对最新版本后再执行。

[^batch-notes]: 批处理运维说明（示例）第 2 章
