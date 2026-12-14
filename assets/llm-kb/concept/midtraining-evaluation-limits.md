---
type: Concept
title: 中途评测的局限：few-shot 波动、污染与能力涌现
description: 预训练中途用标准 benchmark 打分时，小样本波动、基准污染与能力非线性涌现会让分数难以外推，定位应是发现异常而非预测终点。
tags:
  - 预训练
  - 评测
  - 基准污染
  - 能力涌现
  - 检查点
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:23:58+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:03+08:00
x-wiki-brain-content-hash: sha256:f8bd7bd33c7df241b6cc34f2bfdca1f33c5aa816461935facf172aed72884932
sources:
  - id: pretrain-checkpoint-eval
    resource: /raw/20-pretrain-checkpoint-eval.md
    title: 20-pretrain-checkpoint-eval.md
---

# 中途评测的局限：few-shot 波动、污染与能力涌现

预训练是长周期、高成本、不可逆的工程，跑完才发现方向错了，损失的是整段算力；检查点保住「能回得去」，早期评测提供「看得见」的信号[^pretrain-checkpoint-eval]。但中途评测本身有几个系统性陷阱，读分数时必须先知道它们。

# 现象

- **同一检查点分数跳动**：小样本评测对提示格式、示例顺序、解码参数极其敏感，同一检查点在两次评测间可能差出好几个百分点，这种差异往往大于真实进步[^pretrain-checkpoint-eval]。
- **分数虚高且单调上升**：训练语料里若混入了测试题，分数会虚高并随训练单调上升，看起来「能力在增长」，其实是在背诵[^pretrain-checkpoint-eval]。
- **曲线外推得出否定结论**：某些能力在某个规模或某个训练阶段突然出现，用早期检查点的曲线去外推，很容易得出「永远不会具备」的错误结论[^pretrain-checkpoint-eval]。
- **总 loss 平稳而单领域抬升**：总 loss 平稳而某一领域突然抬升，通常意味着配比或数据源出了问题[^pretrain-checkpoint-eval]。

# 可能原因

1. **few-shot 波动大**：小样本评测的方差来自提示格式、示例顺序与解码参数，而非模型能力变化[^pretrain-checkpoint-eval]。
2. **基准污染**：测试题混入训练语料，评测退化为记忆检查，处理思路见 [基准去污染](../concept/benchmark-decontamination.md)[^pretrain-checkpoint-eval]。
3. **能力涌现的非线性**：能力随规模或训练阶段非线性出现，早期曲线不具备外推能力[^pretrain-checkpoint-eval]。
4. **评测呈现方式敏感**：评测结果对信息的呈现方式本身敏感，长上下文场景的典型例子见 [Lost in the Middle](../concept/lost-in-the-middle.md)[^pretrain-checkpoint-eval]。

# 排查入口

- **先摆正定位**：中途评测应该定位为「发现异常」而非「预测终点」，它更适合回答「这一版数据配方有没有让某类能力掉下去」[^pretrain-checkpoint-eval]。
- **固定一份「评测小抄」**：固定的提示模板、固定的样本子集、固定的解码参数，每次只换模型；任何改动都在这份小抄上对比，避免「换了评测脚本导致分数跳变」的假信号[^pretrain-checkpoint-eval]。
- **改用便宜的代理指标**：固定子集的验证困惑度（按领域拆分）、小规模上下文学习准确率、短代码补全通过率、简单算术与格式遵循成功率，样本少、方差可控，适合高频跑[^pretrain-checkpoint-eval]。具体做法见 [预训练代理评测流程](../procedure/pretraining-proxy-evaluation.md)。
- **控制评测成本**：评测算力占比应控制在个位数百分比，靠采样而非全量、分层频率（便宜的代理任务每几百步跑，完整 benchmark 只在里程碑跑）、以及并行化实现；评测与训练抢卡时宁可让评测排队，也不要打断训练[^pretrain-checkpoint-eval]。
- **把决策点前置**：例如某代理指标连续若干次评测低于基线、或某领域验证损失异常上升，就触发人工复核，避免在曲线不好看时凭情绪决定停或不停[^pretrain-checkpoint-eval]。
- **回看资料原文**：检查点策略与早期评测的整体背景见 [预训练过程中的检查点与早期评测](../source/pretrain-checkpoint-eval.md)。

[^pretrain-checkpoint-eval]: 20-pretrain-checkpoint-eval.md，「中途评测的局限」「用小规模代理任务监控」「成本控制」三节。
