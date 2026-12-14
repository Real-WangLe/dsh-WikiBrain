---
type: Concept
title: 预热与学习率衰减调度
description: 预训练常见的 warmup + cosine/linear 衰减，以及可延长中间段的 WSD 三段式调度；补充峰值学习率与 warmup 长度对稳定性的影响。
tags:
  - 预训练
  - 学习率调度
  - 优化器
  - 超参
  - 训练稳定性
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:53:30+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:09:01+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:08+08:00
x-wiki-brain-content-hash: sha256:b98c5260b4210a92e36f161bdb5ecbb86d28b15aa26edd34987c986aeeaa5d40
sources:
  - id: pretrain-stability
    resource: /raw/16-pretrain-stability.md
    title: 16-pretrain-stability.md
  - id: pretrain-optimizer
    resource: /raw/15-pretrain-optimizer.md
    title: 15-pretrain-optimizer.md
---

# 预热与学习率衰减调度

## 现象

预训练中与学习率调度相关的典型可观察现象有四类：

- 训练早期（前若干步）参数剧烈抖动、梯度噪声大，需要把学习率从很小线性升到峰值再进入正常训练[^pretrain-optimizer]。
- 训练中后期出现更新幅度突变与 loss 尖峰（spike），可能与二阶矩估计滞后于当前梯度尺度有关[^pretrain-optimizer]。
- 梯度裁剪长期接近 100% 触发，表现为更新方向被系统性压扁、正常训练变慢[^pretrain-optimizer]。
- 从稳定性视角看，学习率是 loss spike 的一类独立诱因：峰值学习率偏高、warmup 太短会让早期参数更新过猛；衰减阶段学习率突然变化也可能诱发尖峰[^pretrain-stability]。

## 可能原因

**缺少预热或预热不足。** 几乎所有预训练都采用「预热 + 衰减」：前若干步（常见是总步数的百分之零点几到百分之几）把学习率从很小线性升到峰值，避免早期梯度噪声大、参数剧烈抖动；随后按余弦或线性衰减到接近零[^pretrain-optimizer]。

**峰值学习率与 warmup 长度过激。** 峰值学习率偏高、warmup 太短都会让早期参数更新过猛，是 loss spike 的常见诱因之一；对应的稳定化手段是更长的 warmup 与更保守的峰值学习率[^pretrain-stability]。原文未给出具体的 warmup 步数或峰值学习率数值，需要按模型规模与 batch 自行扫描确定[^pretrain-optimizer]。

**衰减形状与训练长度不匹配。** cosine 衰减在固定训练长度下通常更稳；线性衰减实现简单、对长度不匹配更宽容[^pretrain-optimizer]。若训练长度会变，固定形状的衰减容易失配。

**衰减阶段的突变。** 衰减阶段学习率突然变化也可能诱发尖峰，因此学习率曲线应定成可复现的脚本而非手改，任何一次调整都留下记录，事后才能定位是哪次改动引入的不稳定[^pretrain-stability]。

**训练长度需要中途调整。** 近年流行的 WSD（warmup–stable–decay）把训练分成三段：预热、恒定学习率、最后一段快速衰减；好处是中间那段可以随时延长或提前结束，适合需要试跑再决定算力投入的场景，衰减段往往同时配合高质量数据增配，即退火阶段[^pretrain-optimizer]。

**峰值学习率与 batch 不匹配。** 学习率是影响最大的一个超参，与模型规模、batch 大小强相关：batch 越大往往可以用越高的峰值学习率，但存在上限；常见做法是先做小规模学习率扫描，再用平方根类规则外推[^pretrain-optimizer]。

**β2 的二阶矩窗口过长。** β1 通常取 0.9；β2 则常从经典的 0.999 调到 0.95 左右。原因不是「更重视近期梯度」，而是二阶矩的窗口长度：0.999 相当于对上千步的梯度平方做平均，大模型训练步数多、梯度尺度会缓慢漂移，这个估计便会明显滞后于当前尺度，导致分母失配、更新幅度出现突变与尖峰；0.95 把窗口缩短到几十步量级，v 跟得更快，分母更贴近当前尺度。代价是分母本身更抖，常见做法是配合较大的 batch 或更保守的学习率来吸收[^pretrain-optimizer]。

**ε 取值过小。** ε 取 1e-8 一类小值即可，在 FP16 训练中有时需要放大以免除零[^pretrain-optimizer]。

**梯度裁剪阈值过小。** 梯度裁剪一般按全局范数裁到 1.0，它对单个异常 batch 有效，是防 loss spike 的第一道防线；裁剪阈值太小会拖慢正常训练[^pretrain-optimizer]。

**参数分组缺失。** 嵌入层与最终的输出投影参数数量大、梯度稀疏，通常需要更小的学习率或更低的学习率倍率；LayerNorm 的缩放与偏置参数只有几维，梯度噪声大，常见做法是给它们单独分组、关掉权重衰减。把参数按维度与用途分组，各自配学习率倍数与衰减系数，比全局一套超参更稳[^pretrain-optimizer]。权重衰减的典型值在 0.1 上下；对小模型或短训练，衰减过强会限制拟合[^pretrain-optimizer]。

**只靠调学习率兜底。** z-loss、QK-norm 这类结构性手段在实践中往往比事后调学习率更可靠，调度参数不应被当作唯一的稳定化杠杆[^pretrain-stability]。

## 排查入口

1. 先确认调度形状：是 warmup + cosine、warmup + linear，还是 WSD 三段式；预热步数占总步数的比例是否落在百分之零点几到百分之几的常见区间[^pretrain-optimizer]。
2. 核对峰值学习率与 batch 大小的匹配关系，必要时重做小规模学习率扫描并用平方根类规则外推[^pretrain-optimizer]。
3. 检查 β1 / β2 取值（常见 0.9 / 0.95，经典 β2 为 0.999）与 ε（1e-8 一类）是否与训练精度（如 FP16）匹配[^pretrain-optimizer]。
4. 看梯度裁剪触发频率：偶发触发正常，长期接近 100% 说明阈值或学习率需要重设；裁剪阈值参考全局范数 1.0[^pretrain-optimizer]。
5. 检查参数分组配置：嵌入层与输出投影是否用了更低的学习率倍率，LayerNorm 参数是否单独分组并关闭权重衰减，权重衰减是否在 0.1 上下[^pretrain-optimizer]。
6. 若考虑替换优化器（如 Muon 类方法只用于隐藏层矩阵、嵌入与输出层仍用 AdamW），需在自己的规模上做对照实验，因为是否在超大规模上稳定替代 AdamW 仍属开放问题[^pretrain-optimizer]。
7. 怀疑失稳时先查 warmup 长度与峰值学习率是否过激：这两项是 loss spike 的常见诱因，可先加长 warmup、压低峰值学习率再观察[^pretrain-stability]。
8. 确认学习率曲线由脚本生成、可复现且有变更记录，避免手改曲线引入无法追溯的突变[^pretrain-stability]。
9. 在放大到最终规模之前，先用目标配置跑一次「压力短跑」，只跑几百到上千步，观察梯度范数与激活最大值是否平稳[^pretrain-stability]。

相关页面：[loss spike 与训练稳定性](../concept/loss-spike-and-training-stability.md)、[梯度裁剪](../concept/gradient-clipping.md)、[预训练优化器资料](../source/pretrain-optimizer.md)、[AdamW 优化器](../concept/adamw-optimizer.md)。

[^pretrain-stability]: 16-pretrain-stability.md，《训练稳定性：loss spike、梯度裁剪与重启》
[^pretrain-optimizer]: 15-pretrain-optimizer.md，《优化器：AdamW、学习率调度与权重衰减》
