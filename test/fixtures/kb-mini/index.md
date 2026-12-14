---
okf_version: "0.3"
title: kb-mini 测试知识库
description: wiki-brain 知识层测试用的最小 OKF bundle（自建示例数据，数值均为示例值）
---

# kb-mini 测试知识库

wiki-brain 知识层测试用的最小 OKF bundle（自建示例数据，数值均为示例值）

## Source

- [批处理运维说明（示例）](source/batch-notes.md) — 示例版批处理运维说明摘要，覆盖 Runner 与待处理队列。
- [推理服务运维说明（示例）](source/serving-notes.md) — 示例版推理服务运维说明的摘要，覆盖显存打满与 KV 缓存保护。

## Entity

- [分页 KV 缓存](entity/paged-kv.md) — 把请求上下文写入分页 KV 缓存、供推理阶段复用的组件，显存过载时拒绝输出。

## Concept

- [批处理队列水位异常](concept/batch-backlog.md) — 批处理队列水位建立不足或未恢复的故障模式。
- [显存打满](concept/kv-cache-full.md) — 分页 KV 缓存保护动作后拒绝推理输出的故障模式。

## Procedure

- [SOP-批处理-02 批处理队列积压排查](procedure/sop-backlog.md) — 批处理队列积压的示例排查流程，已过复核期限。
- [SOP-推理-01 显存打满排查](procedure/sop-oom.md) — 显存打满的示例排查流程：读错误码、查散热、核对命中率、查 MemQuota。

## Case

- [案例-2026-0101 显存打满误报](case/incident-2026-0101.md) — 一次显存打满复位的处置记录，结论与 SOP 存在冲突。

## Overview

- [批处理排查主线](overview/batch-start.md) — 从现象出发的批处理排查主线（本页是孤页，用来测试孤页检测）。
