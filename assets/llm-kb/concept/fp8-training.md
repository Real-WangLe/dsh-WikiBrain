---
type: Concept
title: FP8 训练：细粒度缩放与硬件算子支持
description: FP8 训练依赖细粒度缩放与硬件/算子支持，通常逐模块灰度替换而非全局切换。
tags:
  - 混合精度
  - FP8
  - 缩放
  - 预训练
  - 数值稳定性
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:07:17+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:06+08:00
x-wiki-brain-content-hash: sha256:ed02206987f03834d26c85620334243951a0648ed96383fcec0e74ce22aea3ec
sources:
  - id: mixed-precision
    resource: /raw/14-pretrain-mixed-precision.md
    title: 14-pretrain-mixed-precision.md
---

# FP8 训练：细粒度缩放与硬件算子支持

## 现象

FP8 是在混合精度思路上再推一步的格式：矩阵乘用低精度、主权重与小量累加用高精度，从而在几乎不掉精度的前提下降低算力与显存开销，但对缩放策略和硬件支持的要求显著提高[^mixed-precision]。

单看格式，FP8 的动态范围远不足以表示激活与梯度，必须靠缩放（scaling）把数值映射进可表示区间[^mixed-precision]。两种常见变体是：E4M3 尾数多、范围小，最大值约 448；E5M2 范围大、精度低[^mixed-precision]。

作为对照，FP16 为 1 位符号、5 位指数、10 位尾数，相对精度约千分之一，但指数范围窄，最大约 6.5 万，最小正规数在 6×10⁻⁵ 量级，容易上溢或下溢；BF16 为 1 位符号、8 位指数、7 位尾数，指数范围与 FP32 相同（约 10³⁸），几乎不会溢出，代价是精度只有约 1/256[^mixed-precision]。

## 可能原因

FP8 的难点不在格式而在缩放粒度[^mixed-precision]：

- 逐张量（per-tensor）缩放只需一个标量，实现简单，但张量内部数值分布很宽时，个别极大值会把整体缩放压小，导致大部分数值被量化到零[^mixed-precision]。
- 因此主流做法是细粒度缩放：按块（如 128×128 的分块）或按通道维护缩放因子，配合延迟缩放（用上一步的统计量估算当前步的 scale），避免每步同步统计带来的开销[^mixed-precision]。

另一半原因是硬件与算子支持[^mixed-precision]：

- FP8 的 GEMM 需要加速器原生支持（较新的数据中心 GPU 已提供），且要求矩阵维度对齐、走专用算子库[^mixed-precision]。
- 注意力、归一化、归约等非 GEMM 部分通常仍留在 BF16/FP32[^mixed-precision]。
- 工程上一般是逐模块灰度替换，而不是一键全局切换[^mixed-precision]。

混合精度的关键约定同样适用于此：前向反向用低精度，但优化器里维护一份 FP32 的主权重（master weights），参数更新在 FP32 上完成，再把结果转回低精度供下一步使用；梯度累加、归约（all-reduce）与 softmax、LayerNorm 这类对精度敏感的算子通常也走 FP32[^mixed-precision]。FP16 必须配 loss scaling（静态缩放需人工试，动态缩放在检测到 inf/nan 时回退并减半、连续多步正常就翻倍），BF16 因为范围足够一般不需要 loss scaling[^mixed-precision]。

## 排查入口

精度下降的常见症状有：loss 在若干步后突然变成 NaN 或 inf；loss 曲线抖动幅度明显变大；梯度范数异常增大或长期为零（下溢）；验证集困惑度比 BF16 基线高出一截却查不出 bug[^mixed-precision]。

建议的排查顺序[^mixed-precision]：

1. 先确认是否有 inf/nan 检查与动态缩放。
2. 再看缩放因子的历史曲线（持续下跌说明有系统性溢出）。
3. 然后检查敏感算子（softmax、LayerNorm、loss 归约）是否误用了低精度。
4. 最后再怀疑格式本身——多数问题出在缩放与算子边界，而不是 BF16 不够准。

实践上还有一条经验：换精度时不要同时改学习率和 batch，否则无法归因；先用小规模短跑对比 loss 曲线前几千步的贴合度，再放大规模[^mixed-precision]。现在更常见的选择是：预训练用 BF16，推理或特定 GEMM 用 FP8，中间态的累加与非 GEMM 算子保持 FP32[^mixed-precision]。

相关页面：本页结论出自 [混合精度与低精度训练：BF16、FP8 与稳定性](../source/mixed-precision-low-precision-training.md)；格式与主权重的基础约定见 [混合精度训练](../concept/mixed-precision-training.md)；实际迁移时按 [低精度迁移检查清单](../procedure/low-precision-migration-checklist.md) 逐项核对。

[^mixed-precision]: 14-pretrain-mixed-precision.md，《混合精度与低精度训练：BF16、FP8 与稳定性》
