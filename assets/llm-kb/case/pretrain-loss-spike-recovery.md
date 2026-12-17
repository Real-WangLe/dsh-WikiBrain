---
type: Case
title: 预训练 loss spike 排查与恢复案例复盘
description: 训练约三分之一处 loss 上冲不回落，根因为放宽长度过滤的长文档叠加峰值学习率，处置为回滚、跳数据、降峰值学习率、收紧裁剪与数据门禁。
tags:
  - 预训练
  - loss-spike
  - 训练稳定性
  - 数据管道
  - 混合精度
  - 案例复盘
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T15:03:03+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T15:16:13+08:00
x-wiki-brain-content-hash: sha256:9086a6b4176d467e2300d77334ea2f02d8ce154f57a5887730d649a656fba27a
sources:
  - id: pretrain-loss-spike-case
    resource: /raw/84-case-pretrain-loss-spike.md
    title: 84-case-pretrain-loss-spike.md
---

# 预训练 loss spike 排查与恢复案例复盘

本页复盘一次中等规模预训练的 loss 上冲事件：模型处于数十亿到百亿参数区间，语料为中英网页、代码与书籍的混合来源，并行采用张量并行、流水线并行与数据并行组合，优化器状态做了切分；训练推进到计划的约三分之一处时 loss 突然上冲且不再回落，最终通过回滚、跳数据与调整超参恢复[^pretrain-loss-spike-case]。原始记录见 [一次预训练 loss spike 的排查与恢复复盘](../source/pretrain-loss-spike-case.md)。

## 故障现象

- 异常出现在一个普通训练日的下午：loss 在几十步的窗口内从平稳下降突然抬升，随后在高位小幅震荡而不回落[^pretrain-loss-spike-case]。
- 同一窗口里，裁剪前的梯度范数出现尖峰，放大到平时的数十倍[^pretrain-loss-spike-case]。
- 个别层的输出激活最大值持续走高，几层归一化后的统计量明显偏离基线[^pretrain-loss-spike-case]。
- loss scale 剧烈抖动，连续多次下调之后仍未自行恢复[^pretrain-loss-spike-case]。
- 事发时学习率正处在预热结束后不久的高位平台段，曲线本身没有跳变，但任何一次异常更新都会被放大[^pretrain-loss-spike-case]。

判断依据是「抬升后不回落」且梯度与激活同时异常，属于必须人工干预的一类，而不是普通抖动；这一判据与 [loss spike 与训练稳定性](../concept/loss-spike-and-training-stability.md) 中的描述一致[^pretrain-loss-spike-case]。

## 处置过程

排查按「越靠近数据越先看」的顺序展开，共五步[^pretrain-loss-spike-case]：

1. 查数据批次：取出问题窗口的样本逐条查看，发现几条长度处于分位数极高端、格式异常的长文档，其中有编码错乱与超长无换行片段[^pretrain-loss-spike-case]。
2. 核对学习率与预热：曲线没有跳变，但此时正处于峰值平台[^pretrain-loss-spike-case]。
3. 查混合精度：loss scale 在大梯度冲击下反复下调，说明上溢确实发生过，而动态缩放的重试机制掩盖了第一次溢出[^pretrain-loss-spike-case]。
4. 查通信与并行切分：逐卡比对梯度范数，没有发现某个并行组独坏，排除了切分错位与集合通信不一致[^pretrain-loss-spike-case]。
5. 查坏样本与重复样本：统计最近若干批次的重复率，确认没有大规模重复，问题收敛到少数长文档上[^pretrain-loss-spike-case]。

根因是两条独立因素叠加：数据管道新上线的一条过滤规则放宽了对文档长度的限制，使一批格式异常的长文档进入训练集；这些文档在注意力里产生极端 logits，在峰值学习率下触发上溢，半精度的 loss scale 反复重试之后仍把一次失控的更新放了过去，导致部分层的参数被推离正常范围。单看数据或单看学习率都不足以解释，必须两者同时具备才会爆发[^pretrain-loss-spike-case]。相关机制分别见 [梯度裁剪](../concept/gradient-clipping.md)、[混合精度训练](../concept/mixed-precision-training.md)、[数据管道常见陷阱](../concept/data-pipeline-pitfalls.md) 与 [分布式训练故障](../concept/distributed-training-failures.md)。

处置分四步[^pretrain-loss-spike-case]：

1. 回滚到异常发生前的检查点，跳过含问题样本的数据段[^pretrain-loss-spike-case]。
2. 把峰值学习率下调一档，并延长预热[^pretrain-loss-spike-case]。
3. 收紧梯度裁剪阈值，给 loss scale 增加「连续下调即暂停」的保护[^pretrain-loss-spike-case]。
4. 在数据入口恢复长度上限并新增格式校验[^pretrain-loss-spike-case]。

恢复训练后观察三项：loss 曲线重新贴合对照实验的走势；裁剪前梯度范数的中位数与高分位数回到基线带内；各层激活最大值不再单调爬升。三项同时满足才认为恢复有效，只盯 loss 一项很容易误判[^pretrain-loss-spike-case]。回滚与跳数据的通用做法见 [训练稳定性回滚流程](../procedure/training-stability-rollback.md)。

## 结论

- 抬升后不回落就不是抖动，先回滚再分析[^pretrain-loss-spike-case]。
- 排查从数据开始，再往超参与数值走[^pretrain-loss-spike-case]。
- 梯度、激活、loss scale 三条曲线要对齐到同一时间轴看前兆[^pretrain-loss-spike-case]。
- 过滤规则的任何放宽都当作风险变更来评审[^pretrain-loss-spike-case]。
- 恢复的判据要包含梯度与激活，不能只看 loss[^pretrain-loss-spike-case]。
- 把「跳过坏数据」做成常规能力，而不是临时写的脚本[^pretrain-loss-spike-case]。

监控上固定记录裁剪前梯度范数的分位数、各层激活的最大绝对值、loss scale 的变化与跳步次数，并为「连续若干步梯度范数超出基线数倍」设置自动暂停；数据侧建立门禁，长度分位数、重复率、编码异常比例、符号与数字占比任一越界即拦截并留样[^pretrain-loss-spike-case]。

## 待复核

- 原文只给出「数十亿到百亿参数」「约三分之一处」「几十步窗口」「数十倍」等量级描述，未给出具体参数量、步数、梯度范数倍数与学习率数值；如需把这些写成阈值，须补充原始日志或配置，原文未给出[^pretrain-loss-spike-case]。
- 「峰值学习率下调一档」「延长预热」的具体幅度原文未给出，复用时需按各自实验基线重新标定[^pretrain-loss-spike-case]。
- 自动暂停的「连续若干步」「超出基线数倍」两个参数原文未给出具体取值[^pretrain-loss-spike-case]。
- 数据门禁四项指标（长度分位数、重复率、编码异常比例、符号与数字占比）的越界阈值原文未给出[^pretrain-loss-spike-case]。

[^pretrain-loss-spike-case]: 84-case-pretrain-loss-spike.md（一次预训练 loss spike 的排查与恢复复盘：背景、症状与时间线、排查顺序、根因、处置与验证、后续监控与可复用清单）
