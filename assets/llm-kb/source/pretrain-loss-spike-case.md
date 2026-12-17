---
type: Source
title: 一次预训练 loss spike 的排查与恢复复盘（资料摘要）
description: 一份中等规模预训练故障记录：loss 抬升不回落、梯度与激活异常，经回滚、跳数据与调参恢复，并给出监控与数据门禁清单。
tags:
  - 预训练
  - loss-spike
  - 训练稳定性
  - 混合精度
  - 数据质量
  - 复盘
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T15:03:03+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T15:17:15+08:00
x-wiki-brain-content-hash: sha256:144e6d11c5153d34fc9874a4723f6e4647943a4659cf0bd0774ab7475b293e58
sources:
  - id: pretrain-loss-spike-case
    resource: /raw/84-case-pretrain-loss-spike.md
    title: 84-case-pretrain-loss-spike.md
---

# 一次预训练 loss spike 的排查与恢复复盘（资料摘要）

# 资料信息

本页是对原始故障记录《一次预训练 loss spike 的排查与恢复复盘》的摘要。原文以时间顺序记录了一次中等规模预训练中 loss 异常抬升的观测、判断与处置过程[^pretrain-loss-spike-case]。

- 文档版本：原文未给出。
- 作者：原文未给出。
- 生效日期：原文未给出。
- 训练规模：模型在数十亿到百亿参数区间，单次训练跨越数十天量级[^pretrain-loss-spike-case]。
- 数据构成：中英网页、代码与书籍的混合来源，网页语料占比最高，代码与书籍作为补充[^pretrain-loss-spike-case]。
- 并行与精度：张量并行放在节点内、流水线并行跨节点、数据并行配合优化器状态切分；混合精度以半精度计算、单精度保存主权重[^pretrain-loss-spike-case]。

# 覆盖范围

## 讲了什么

原文覆盖了从症状识别到恢复验证的完整链条，可作为同类故障的参照样本：

1. **症状与判据**：loss 在几十步的窗口内从平稳下降突然抬升，随后在高位小幅震荡而不回落；同一窗口里裁剪前的梯度范数出现尖峰，放大到平时的数十倍；个别层的输出激活最大值持续走高，几层归一化后的统计量明显偏离基线；loss scale 剧烈抖动，连续多次下调之后仍未自行恢复。原文给出的判断依据是「抬升后不回落，且梯度与激活同时异常」，属于必须人工干预的一类[^pretrain-loss-spike-case]。相关机理见 [loss spike 与训练稳定性](../concept/loss-spike-and-training-stability.md)。
2. **排查顺序**：按「越靠近数据越先看」展开——先查数据批次，再核对学习率与预热，然后查混合精度，接着查通信与并行切分，最后查坏样本与重复样本[^pretrain-loss-spike-case]。其中混合精度环节的细节见 [混合精度训练](../concept/mixed-precision-training.md)，数据侧的常见问题见 [数据管道常见陷阱](../concept/data-pipeline-pitfalls.md)。
3. **根因**：两条独立因素叠加。数据管道新上线的一条过滤规则放宽了对文档长度的限制，使一批格式异常的长文档进入训练集；这些文档在注意力里产生极端 logits，在峰值学习率下触发上溢，半精度的 loss scale 反复重试之后仍把一次失控的更新放了过去，导致部分层的参数被推离正常范围。单看数据或单看学习率都不足以解释[^pretrain-loss-spike-case]。
4. **处置与验证**：回滚到异常发生前的检查点并跳过含问题样本的数据段；把峰值学习率下调一档并延长预热；收紧梯度裁剪阈值，给 loss scale 增加「连续下调即暂停」的保护；在数据入口恢复长度上限并新增格式校验。恢复判据要求 loss 曲线、裁剪前梯度范数的中位数与高分位数、各层激活最大值三项同时满足[^pretrain-loss-spike-case]。处置动作的通用化见 [训练稳定性回滚处置流程](../procedure/training-stability-rollback.md)，裁剪阈值的背景见 [梯度裁剪](../concept/gradient-clipping.md)。
5. **后续监控与可复用清单**：固定记录裁剪前梯度范数的分位数、各层激活的最大绝对值、loss scale 的变化与跳步次数，并为「连续若干步梯度范数超出基线数倍」设置自动暂停；数据侧建立长度分位数、重复率、编码异常比例、符号与数字占比的门禁，任一越界即拦截并留样[^pretrain-loss-spike-case]。

完整案例式记录见 [一次预训练 loss spike 的排查与恢复复盘](../case/pretrain-loss-spike-recovery.md)。

## 没讲什么

- 未给出具体的模型参数量、训练 token 数、批次大小、学习率数值、裁剪阈值数值与 loss scale 的具体取值，原文均以「数十亿到百亿」「一档」「数十倍」等相对表述描述[^pretrain-loss-spike-case]。
- 未给出故障发生的具体日期与训练步数，仅说明出现在「一个普通训练日的下午」、训练推进到计划的约三分之一处[^pretrain-loss-spike-case]。
- 未给出问题样本的具体条数、长度分位数阈值与编码异常比例阈值[^pretrain-loss-spike-case]。
- 未给出硬件型号、集群规模与通信库版本[^pretrain-loss-spike-case]。
- 延伸阅读部分仅列出 PaLM、BLOOM、OPT、Megatron-LM 与《Deduplicating Training Data Makes Language Models Better》等文献名称，未展开对照分析[^pretrain-loss-spike-case]。

[^pretrain-loss-spike-case]: 84-case-pretrain-loss-spike.md，《一次预训练 loss spike 的排查与恢复复盘》
