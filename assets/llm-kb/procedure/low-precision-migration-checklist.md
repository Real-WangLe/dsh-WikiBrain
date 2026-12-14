---
type: Procedure
title: 低精度迁移与精度下降排查检查清单
description: 从 FP16/BF16/FP8 迁移时先确认 inf/nan 与缩放策略，再小规模短跑对比 loss 曲线并逐项排查敏感算子。
tags:
  - 混合精度
  - FP8
  - 训练稳定性
  - 排查
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:07:17+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:24+08:00
x-wiki-brain-content-hash: sha256:806dc8c72cd075da79bfe4126843e546fa7259cba437dff160f60a6e6bd31353
sources:
  - id: mixed-precision
    resource: /raw/14-pretrain-mixed-precision.md
    title: 14-pretrain-mixed-precision.md
---

# 低精度迁移与精度下降排查检查清单

# 适用条件

- 把预训练从 FP16 迁到 BF16，或准备引入 FP8 训练时，按本清单逐项确认[^mixed-precision]。
- 已经出现精度下降症状时使用：loss 在若干步后突然变成 NaN 或 inf、loss 曲线抖动幅度明显变大、梯度范数异常增大或长期为零（下溢）、验证集困惑度比 BF16 基线高出一截却查不出 bug[^mixed-precision]。
- 背景知识见 [混合精度训练](../concept/mixed-precision-training.md) 与 [FP8 训练](../concept/fp8-training.md)；原始资料摘要见 [混合精度与低精度训练：BF16、FP8 与稳定性](../source/mixed-precision-low-precision-training.md)。

# 步骤

1. 先确认是否有 inf/nan 检查与动态缩放。FP16 必须配 loss scaling：把 loss 乘一个大的常数使梯度整体上移、避开下溢，更新前再除回去；静态缩放需要人工试，动态缩放（检测到 inf/nan 就回退并减半，连续多步正常就翻倍）更常用[^mixed-precision]。
2. 查看缩放因子的历史曲线。持续下跌说明存在系统性溢出[^mixed-precision]。
3. 检查敏感算子是否误用了低精度：softmax、LayerNorm、loss 归约这类对精度敏感的算子通常走 FP32，梯度累加与归约（all-reduce）也走 FP32[^mixed-precision]。
4. 确认主权重约定：前向反向用低精度，但优化器里维护一份 FP32 的主权重（master weights），参数更新在 FP32 上完成，再把结果转回低精度供下一步使用[^mixed-precision]。
5. 若已上 FP8，检查缩放粒度。逐张量（per-tensor）缩放只需一个标量、实现简单，但张量内部数值分布很宽时，个别极大值会把整体缩放压小，导致大部分数值被量化到零；主流做法是按块（如 128×128 的分块）或按通道维护缩放因子，配合延迟缩放（用上一步的统计量估算当前步的 scale）[^mixed-precision]。
6. 确认 FP8 的硬件与算子支持：FP8 的 GEMM 需要加速器原生支持，且要求矩阵维度对齐、走专用算子库；注意力、归一化、归约等非 GEMM 部分通常仍留在 BF16/FP32，工程上逐模块灰度替换，而不是一键全局切换[^mixed-precision]。
7. 换精度时不要同时改学习率和 batch，否则无法归因[^mixed-precision]。
8. 先用小规模短跑对比 loss 曲线前几千步的贴合度，再放大规模[^mixed-precision]；分布式环境下的连通性与基本正确性可先按 [分布式训练冒烟测试](../procedure/distributed-training-smoke-test.md) 走一遍。
9. 最后再怀疑格式本身——多数问题出在缩放与算子边界，而不是 BF16 不够准[^mixed-precision]。

# 注意

- 三种格式的数值特性决定了排查重点：FP16 为 1 位符号、5 位指数、10 位尾数，相对精度约千分之一，但指数范围窄，最大约 6.5 万，最小正规数在 6×10⁻⁵ 量级，容易上溢或下溢；BF16 为 1 位符号、8 位指数、7 位尾数，指数范围与 FP32 相同（约 10³⁸），几乎不会溢出，代价是精度只有约 1/256；FP8 的 E4M3 尾数多、范围小（最大值约 448），E5M2 范围大、精度低，单看格式动态范围远不足以表示激活与梯度，必须靠缩放把数值映射进可表示区间[^mixed-precision]。
- BF16 因为范围足够，一般不需要 loss scaling，这也是它更省心的主要原因[^mixed-precision]。
- 从 FP16 换到 BF16 后溢出类问题大幅减少，代价是同等数值下有效尾数变少、理论上精度略低，但实测在常规预训练规模上差距很小[^mixed-precision]。
- 现在更常见的组合是：预训练用 BF16，推理或特定 GEMM 用 FP8，中间态的累加与非 GEMM 算子保持 FP32[^mixed-precision]。

[^mixed-precision]: 14-pretrain-mixed-precision.md，《混合精度与低精度训练：BF16、FP8 与稳定性》
