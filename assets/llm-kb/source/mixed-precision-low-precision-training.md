---
type: Source
title: 混合精度与低精度训练：BF16、FP8 与稳定性（资料摘要）
description: 一份讲混合精度与低精度训练的资料：FP16/BF16/FP8 数值特性、主权重与 loss scaling、FP8 缩放粒度与硬件要求、迁移差别及精度下降排查。
tags:
  - 混合精度
  - BF16
  - FP8
  - 预训练
  - 数值稳定性
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:07:17+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:29+08:00
x-wiki-brain-content-hash: sha256:7f22bb7e7982caa86a115b58f50384447cbfd199e4020e258d3624fedefb999f
sources:
  - id: mixed-precision
    resource: /raw/14-pretrain-mixed-precision.md
    title: 14-pretrain-mixed-precision.md
---

# 混合精度与低精度训练：BF16、FP8 与稳定性（资料摘要）

# 资料信息

- 原始文件：`/raw/14-pretrain-mixed-precision.md`，标题《混合精度与低精度训练：BF16、FP8 与稳定性》[^mixed-precision]
- 作者、版本号、生效日期：原文未给出[^mixed-precision]
- 资料性质：概念性综述，面向大模型预训练的精度格式选型与稳定性排查，不含具体框架代码或配置样例[^mixed-precision]

# 覆盖范围

**讲了什么**

- 混合精度的基本约定：前向反向用低精度格式做矩阵乘，优化器里维护一份 FP32 主权重（master weights），参数更新在 FP32 上完成，再转回低精度供下一步使用；梯度累加、归约（all-reduce）以及 softmax、LayerNorm 这类精度敏感算子通常也走 FP32[^mixed-precision]。
- 三种格式的数值特性：FP16 为 1 位符号、5 位指数、10 位尾数，相对精度约千分之一，最大约 6.5 万，最小正规数在 6×10⁻⁵ 量级，容易上溢或下溢；BF16 为 1 位符号、8 位指数、7 位尾数，指数范围与 FP32 相同（约 10³⁸），精度约 1/256；FP8 常见 E4M3（最大值约 448）与 E5M2 两种变体，动态范围远不足以直接表示激活与梯度，必须靠缩放映射进可表示区间[^mixed-precision]。
- FP16 必须配 loss scaling：静态缩放需人工试，动态缩放（检测到 inf/nan 就回退并减半，连续多步正常就翻倍）更常用；BF16 因范围足够一般不需要 loss scaling[^mixed-precision]。
- FP8 的难点在缩放粒度而非格式：逐张量缩放实现简单，但张量内分布很宽时个别极大值会把整体缩放压小、导致大部分数值被量化到零，因此主流做法是按块（如 128×128 的分块）或按通道维护缩放因子，并配合延迟缩放（用上一步统计量估算当前步 scale）[^mixed-precision]。
- FP8 的硬件与算子前提：GEMM 需要加速器原生支持（较新的数据中心 GPU 已提供），要求矩阵维度对齐、走专用算子库；注意力、归一化、归约等非 GEMM 部分通常仍留在 BF16/FP32，工程上逐模块灰度替换而非一键全局切换[^mixed-precision]。
- 从 FP16 迁移到 BF16 的实际差别：BF16 大幅减少溢出回滚问题，代价是同等数值下有效尾数变少、理论精度略低，但实测在常规预训练规模上差距很小；常见组合是预训练用 BF16、推理或特定 GEMM 用 FP8、中间态累加与非 GEMM 算子保持 FP32[^mixed-precision]。
- 精度下降的典型症状与排查顺序：loss 若干步后突然 NaN/inf、loss 曲线抖动变大、梯度范数异常增大或长期为零（下溢）、验证集困惑度高于 BF16 基线却查不出 bug；排查先确认 inf/nan 检查与动态缩放，再看缩放因子历史曲线（持续下跌说明系统性溢出），然后检查敏感算子是否误用低精度，最后才怀疑格式本身[^mixed-precision]。
- 一条实验方法学经验：换精度时不要同时改学习率和 batch，否则无法归因；先用小规模短跑对比 loss 曲线前几千步的贴合度，再放大规模[^mixed-precision]。

**没讲什么**

- 未给出任何具体框架（如 PyTorch AMP、Transformer Engine）的 API、配置项或代码示例[^mixed-precision]。
- 未给出 loss scaling 的具体初值、翻倍/减半的步数阈值，也未给出 FP8 缩放因子的计算公式[^mixed-precision]。
- 未给出「精度下降多少算异常」的量化判据，也未给出困惑度偏差的容差数值[^mixed-precision]。
- 未涉及 FP4 等更低精度格式，也未涉及推理侧量化（INT8/INT4）[^mixed-precision]。

**本资料支撑的知识页**

- 混合精度的整体机制与主权重、loss scaling 约定：[混合精度训练](../concept/mixed-precision-training.md)
- FP8 的缩放粒度、硬件要求与灰度替换策略：[FP8 训练](../concept/fp8-training.md)
- 换精度时的实验与排查顺序：[低精度迁移检查清单](../procedure/low-precision-migration-checklist.md)

[^mixed-precision]: 14-pretrain-mixed-precision.md《混合精度与低精度训练：BF16、FP8 与稳定性》全文；原文未给出章节号与页码。
