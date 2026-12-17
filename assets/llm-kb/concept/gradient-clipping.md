---
type: Concept
title: 全局范数梯度裁剪
description: 按全局范数把梯度裁到 1.0，作为防 loss spike 的第一道防线，并监控裁剪前原始范数判断阈值是否合理。
tags:
  - 预训练
  - 优化器
  - 梯度裁剪
  - loss spike
  - 训练稳定性
  - 故障复盘
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:53:30+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:09:01+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T15:03:03+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:07+08:00
  - by: human:reviewer
    at: 2026-12-14T15:16:31+08:00
x-wiki-brain-content-hash: sha256:5207ce7c6c5132092b66237654a484ba7a1a47c213083bec0bacf5f5c14b8c72
sources:
  - id: pretrain-loss-spike-case
    resource: /raw/84-case-pretrain-loss-spike.md
    title: 84-case-pretrain-loss-spike.md
  - id: pretrain-stability
    resource: /raw/16-pretrain-stability.md
    title: 16-pretrain-stability.md
  - id: pretrain-optimizer
    resource: /raw/15-pretrain-optimizer.md
    title: 15-pretrain-optimizer.md
---

# 全局范数梯度裁剪

## 现象

训练中出现 loss spike（损失突然尖峰）时，往往伴随更新幅度突变；梯度裁剪是最基础的一道稳定化手段，按全局范数裁到固定阈值（常用 1.0），把单个坏 batch 的影响限制住[^pretrain-stability]。它对单个异常 batch 有效，是防 loss spike 的第一道防线[^pretrain-optimizer]。

裁剪阈值太小会拖慢正常训练，表现为更新方向被系统性压扁[^pretrain-optimizer]。

需要注意：裁剪后的梯度范数会掩盖问题，监控时应记录裁剪前的原始值[^pretrain-stability]。

一次实际故障中，loss 在几十步窗口内抬升的同时，裁剪前的梯度范数出现尖峰、放大到平时的数十倍，随后 loss 在高位震荡不回落；这类「梯度与激活同时异常」的情形属于必须人工干预的一类[^pretrain-loss-spike-case]。

## 可能原因

- 数据异常：某个 batch 里出现超长重复串、乱码、编码错乱或格式极端（如整段无空白的符号），会在注意力里产生极大 logits，进而引发梯度爆炸[^pretrain-stability]。实际故障中即由数据管道放宽文档长度限制、放进一批格式异常的长文档触发[^pretrain-loss-spike-case]。
- 学习率设置：峰值学习率偏高、warmup 太短，都会让早期参数更新过猛；衰减阶段学习率突然变化也可能诱发[^pretrain-stability]。
- 数值精度：FP16 下 attention logits 或 softmax 上溢；缩放策略失配导致梯度下溢为零，模型「停止学习」后再突然被大梯度冲击；BF16 缓解了范围问题，但没解决分布漂移，详见 [混合精度训练](../concept/mixed-precision-training.md)[^pretrain-stability]。
- 架构与初始化：残差分支的输出范数随深度累积、LayerNorm 参数漂移、注意力 logits 无界增长，这些是慢性问题，会在某一步集中爆发[^pretrain-stability]。
- 二阶矩估计滞后于当前梯度尺度：β2 取经典的 0.999 相当于对上千步的梯度平方做平均，大模型训练步数多、梯度尺度缓慢漂移时该估计明显滞后，导致分母失配、更新幅度出现突变与尖峰；把 β2 调到 0.95 左右可把窗口缩短到几十步量级，使分母更贴近当前尺度，代价是分母本身更抖，常见做法是配合较大的 batch 或更保守的学习率来吸收[^pretrain-optimizer]。
- 阈值或学习率设置不当：裁剪长期触发说明问题不在单个异常 batch，而在整体尺度设定[^pretrain-optimizer]。

## 排查入口

1. 看裁剪触发频率：偶发触发正常；长期接近 100% 说明阈值或学习率需要重设[^pretrain-optimizer]。
2. 若正常训练被拖慢、更新方向被系统性压扁，先怀疑裁剪阈值太小[^pretrain-optimizer]。
3. 监控裁剪前的原始梯度范数：spike 发生前通常能看到前兆，例如梯度范数在几十步内缓慢爬升[^pretrain-stability]。
4. 把梯度范数与 loss 画在同一时间轴上，同时记录更新范数与参数范数之比（突然变大说明步长失控）、各层激活的最大绝对值（定位是哪一层先炸）、loss scale（FP16 训练时）以及注意力熵[^pretrain-stability]。
5. 逐卡比对梯度范数，确认不是某个并行组独坏，以排除切分错位与集合通信不一致[^pretrain-loss-spike-case]。
6. 若裁剪之外仍有尖峰，转查二阶矩窗口（β2 是否仍为 0.999）与学习率设定，参见 [AdamW 优化器](../concept/adamw-optimizer.md) 与 [学习率调度](../concept/learning-rate-schedule.md)[^pretrain-optimizer]。
7. 结构性手段往往比事后调学习率更可靠：z-loss 在 softmax 分母的对数上施加惩罚，抑制 logits 整体幅度漂移；QK-norm 在计算注意力分数前对 query 与 key 做归一化，直接掐掉 logits 无界增长的通路[^pretrain-stability]。
8. 训练前先用目标配置跑一次「压力短跑」，只跑几百到上千步，观察梯度范数与激活最大值是否平稳[^pretrain-stability]。
9. 真正发生 spike 时先回滚：从最近的检查点恢复（通常往前退几百到上千步，避开被污染的数据段），跳过出问题的那批数据（skip data），再重新前进；跳过多少步没有定论，工程上常按「回滚步数的若干倍」试，观察是否复发。轻微抖动后自行恢复的往往不必干预，一旦 loss 抬升后不回落、或梯度范数持续异常放大，就必须回滚[^pretrain-stability]。具体动作见 [训练稳定性回滚流程](../procedure/training-stability-rollback.md)，本次故障的完整时间线见案例 [预训练 loss spike 排查与恢复](../case/pretrain-loss-spike-recovery.md)[^pretrain-loss-spike-case]。
10. 恢复动作里包含「收紧梯度裁剪阈值」这一项，与下调峰值学习率、延长预热、给 loss scale 增加「连续下调即暂停」保护、在数据入口恢复长度上限并新增格式校验一起执行；收紧后的具体阈值原文未给出[^pretrain-loss-spike-case]。
11. 恢复判据不能只看 loss：要求 loss 曲线重新贴合对照实验走势、裁剪前梯度范数的中位数与高分位数回到基线带内、各层激活最大值不再单调爬升，三项同时满足才算恢复有效[^pretrain-loss-spike-case]。
12. 长期监控固定记录裁剪前梯度范数的分位数、各层激活的最大绝对值、loss scale 变化与跳步次数，并为「连续若干步梯度范数超出基线数倍」设置自动暂停[^pretrain-loss-spike-case]。
13. loss spike 的完整诱因分类与稳定化组合拳见 [loss spike 与训练稳定性](../concept/loss-spike-and-training-stability.md)；超参全貌见资料摘要 [优化器：AdamW、学习率调度与权重衰减](../source/pretrain-optimizer.md)[^pretrain-optimizer]；本次故障的原始记录见 [一次预训练 loss spike 的排查与恢复复盘](../source/pretrain-loss-spike-case.md)[^pretrain-loss-spike-case]。

[^pretrain-loss-spike-case]: 84-case-pretrain-loss-spike.md，「症状与时间线」「排查顺序」「处置与验证」「后续监控与可复用清单」各节。
[^pretrain-optimizer]: 15-pretrain-optimizer.md，「关键超参与实践取值」一节（梯度裁剪段落）及「warmup 与衰减」「Adam 与解耦权重衰减」相关段落。
[^pretrain-stability]: 16-pretrain-stability.md，「loss spike 的常见诱因」「稳定化手段」「预防优于抢救」「回滚与数据跳过」「监控指标」各节。
