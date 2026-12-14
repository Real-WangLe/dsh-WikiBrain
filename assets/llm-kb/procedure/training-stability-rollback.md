---
type: Procedure
title: 训练稳定性监控与回滚流程
description: 从压力短跑、监控曲线到按规则回滚检查点并跳过异常数据的处置流程。
tags:
  - 训练稳定性
  - loss spike
  - 回滚
  - 监控
  - 预训练
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:09:01+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T15:03:03+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:26+08:00
  - by: human:reviewer
    at: 2026-12-14T15:17:06+08:00
x-wiki-brain-content-hash: sha256:e2b97bcfa03bd47af6c8658c52cdbc8c5cddd8fac1983026b83c30b7c3355de7
sources:
  - id: pretrain-loss-spike-case
    resource: /raw/84-case-pretrain-loss-spike.md
    title: 84-case-pretrain-loss-spike.md
  - id: pretrain-stability
    resource: /raw/16-pretrain-stability.md
    title: 16-pretrain-stability.md
---

# 训练稳定性监控与回滚流程

# 适用条件

本流程适用于大模型预训练阶段的稳定性保障与异常处置：训练周期动辄数周乃至数十天量级，一次不可恢复的 loss 爆炸就可能让整段计算作废，因此稳定性要按「监控、预防与回滚的组合拳」组织，而不是等出事后再临时调试[^pretrain-stability]。

触发情形：

- 正式放大规模之前的配置验证阶段，需先确认梯度范数与激活最大值是否平稳[^pretrain-stability]；
- 训练中出现 loss spike，需判断是「可自愈的轻微抖动」还是「必须回滚」[^pretrain-stability]；
- 怀疑不稳定源自数据管道（例如新上线的过滤规则出岔子）[^pretrain-stability]。

配套案例见 [预训练 loss spike 排查与恢复复盘](../case/pretrain-loss-spike-recovery.md)，原始记录见 [84-case-pretrain-loss-spike.md](../source/pretrain-loss-spike-case.md)；机理背景见 [loss spike 与训练稳定性](../concept/loss-spike-and-training-stability.md)。

# 步骤

1. **先做压力短跑。** 用目标配置只跑几百到上千步，观察梯度范数与激活最大值是否平稳[^pretrain-stability]。
2. **把学习率曲线脚本化。** 曲线定成可复现脚本而非手改，任何调整都留记录，事后才能定位是哪次改动引入的不稳定[^pretrain-stability]。
3. **在数据侧加异常样本拦截。** 拦截超长重复串、极端符号比例、编码错误等样本，成本很低但能消掉相当一部分 spike 源[^pretrain-stability]。
4. **铺开监控指标。** 至少持续记录：裁剪前的梯度范数（裁剪后的值会掩盖问题）、更新范数与参数范数之比、各层激活的最大绝对值、loss scale（FP16 训练时）、注意力熵[^pretrain-stability]。
5. **把指标与 loss 画在同一时间轴上读前兆。** spike 前通常能看到前兆，例如梯度范数在几十步内缓慢爬升[^pretrain-stability]。
6. **判断 spike 的可自愈性。** 轻微抖动后自行恢复的往往不必干预；一旦 loss 抬升后不回落，且梯度与激活同时异常，就属于必须人工干预的一类[^pretrain-stability][^pretrain-loss-spike-case]。
7. **按「越靠近数据越先看」的顺序排查。** 查数据批次（长度处于分位数极高端、编码错乱、超长无换行片段）→ 核对学习率与预热（是否处于峰值平台）→ 查混合精度 loss scale 是否反复下调 → 逐卡比对梯度范数排除并行切分与集合通信问题 → 统计重复率排除大规模重复样本[^pretrain-loss-spike-case]。
8. **执行回滚。** 从最近的检查点恢复，通常往前退几百到上千步，避开被污染的数据段[^pretrain-stability]；并跳过含问题样本的数据段[^pretrain-loss-spike-case]。
9. **同步收紧超参与保护。** 峰值学习率下调一档、延长预热、收紧梯度裁剪阈值、给 loss scale 增加「连续下调即暂停」的保护、在数据入口恢复长度上限并新增格式校验[^pretrain-loss-spike-case]。
10. **按三项判据验证恢复。** loss 曲线重新贴合对照实验走势、裁剪前梯度范数的中位数与高分位数回到基线带内、各层激活最大值不再单调爬升；三项同时满足才算恢复有效，只盯 loss 容易误判[^pretrain-loss-spike-case]。
11. **把「是否回滚」写成明确规则。** 用规则替代临场判断，并为「连续若干步梯度范数超出基线数倍」设置自动暂停[^pretrain-stability][^pretrain-loss-spike-case]。

# 注意

- 监控梯度范数必须记录**裁剪前**的原始值，裁剪后的值会掩盖问题[^pretrain-stability]。
- 稳定性应作为训练前的设计项：更长 warmup、更保守的峰值学习率、对 embedding 层单独降学习率、把敏感算子留在 FP32；结构性手段（z-loss、QK-norm、注意力输出缩放、残差分支范数约束）往往比事后调学习率更可靠[^pretrain-stability]。
- 精度方面，FP16 下 attention logits 或 softmax 可能上溢，缩放策略失配会导致梯度下溢为零、模型「停止学习」后再突然被大梯度冲击；BF16 缓解了范围问题，但没解决分布漂移[^pretrain-stability]。详见 [混合精度训练](../concept/mixed-precision-training.md)。
- 根因常是两条独立因素叠加：数据侧放宽长度限制 + 学习率处于峰值平台，单看数据或单看学习率都不足以解释[^pretrain-loss-spike-case]。
- 数据侧门禁指标：长度分位数、重复率、编码异常比例、符号与数字占比，任一越界即拦截并留样；过滤规则的任何放宽都当作风险变更评审[^pretrain-loss-spike-case]。
- 回滚步数与跳过步数原文未给出确定数值，只有「几百到上千步」与「回滚步数的若干倍」这类工程经验区间，落地需结合自身训练记录判断[^pretrain-stability]。
- 相关页面：[梯度裁剪](../concept/gradient-clipping.md)、[数据管道陷阱](../concept/data-pipeline-pitfalls.md)。

[^pretrain-stability]: 16-pretrain-stability.md（训练稳定性：loss spike、梯度裁剪与重启）
[^pretrain-loss-spike-case]: 84-case-pretrain-loss-spike.md（一次预训练 loss spike 的排查与恢复复盘：症状与时间线、排查顺序、根因、处置与验证）
