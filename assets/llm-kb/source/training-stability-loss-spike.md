---
type: Source
title: 训练稳定性：loss spike、梯度裁剪与重启（资料摘要）
description: 一份讲 loss spike 四类诱因、梯度裁剪/z-loss/QK-norm 等稳定化手段、回滚与数据跳过流程及监控指标的资料。
tags:
  - 训练稳定性
  - loss-spike
  - 梯度裁剪
  - 预训练
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:09:01+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:33+08:00
x-wiki-brain-content-hash: sha256:100fc677cc1ae2495e13a706e6e17a1aad64e4920f805d564a37f52f3f776e21
sources:
  - id: pretrain-stability
    resource: /raw/16-pretrain-stability.md
    title: 16-pretrain-stability.md
---

# 训练稳定性：loss spike、梯度裁剪与重启（资料摘要）

# 资料信息

- 资料文件：`/raw/16-pretrain-stability.md`，标题《训练稳定性：loss spike、梯度裁剪与重启》[^pretrain-stability]
- 版本、作者、生效日期：原文未给出[^pretrain-stability]
- 主题定位：大模型预训练中的训练稳定性问题，作者明确说明「没有银弹」，本质是监控、预防与回滚的组合拳[^pretrain-stability]

# 覆盖范围

**讲了什么**

- loss spike 的四类常见诱因：数据异常（超长重复串、乱码、编码错乱、格式极端样本在注意力里产生极大 logits）、学习率（峰值偏高、warmup 太短、衰减阶段突变）、数值精度（FP16 下 attention logits 或 softmax 上溢、缩放策略失配导致梯度下溢后再被大梯度冲击；BF16 缓解范围问题但未解决分布漂移）、架构与初始化（残差分支输出范数随深度累积、LayerNorm 参数漂移、注意力 logits 无界增长）[^pretrain-stability]
- 稳定化手段：按全局范数裁剪到固定阈值（常用 1.0）的梯度裁剪、在 softmax 分母对数上施加惩罚的 z-loss（PaLM 等模型采用过）、在计算注意力分数前对 query 与 key 归一化的 QK-norm，以及更长 warmup、更保守的峰值学习率、对 embedding 层单独降学习率、把敏感算子留在 FP32[^pretrain-stability]
- 预防措施：用目标配置跑几百到上千步的「压力短跑」观察梯度范数与激活最大值、把学习率曲线定成可复现脚本并留记录、在数据侧拦截异常样本[^pretrain-stability]
- 回滚与数据跳过：从最近检查点恢复（通常往前退几百到上千步）、跳过出问题的数据批、再重新前进；跳过步数原文未给出定论，工程上常按「回滚步数的若干倍」试[^pretrain-stability]
- 监控指标：裁剪前的梯度范数、更新范数与参数范数之比、各层激活最大绝对值、loss scale（FP16 训练时）、注意力熵[^pretrain-stability]

**没讲什么**

- 未给出任何具体模型的超参数取值、训练规模或实验数据，除「常用 1.0」的裁剪阈值外没有其他数值阈值[^pretrain-stability]
- 未给出回滚步数、跳过步数的确定公式，只说明「没有定论」与经验做法[^pretrain-stability]
- 未给出各监控指标的告警阈值与采集频率[^pretrain-stability]
- 文末仅列出延伸阅读条目（PaLM、RNN 梯度裁剪经典论文、Scaling Vision Transformers to 22 Billion Parameters、Megatron-LM 训练配置文档），未展开内容[^pretrain-stability]

**相关页面**

- [loss spike 与训练稳定性](../concept/loss-spike-and-training-stability.md)
- [梯度裁剪](../concept/gradient-clipping.md)
- [混合精度训练](../concept/mixed-precision-training.md)
- [学习率调度](../concept/learning-rate-schedule.md)
- [训练稳定性回滚流程](../procedure/training-stability-rollback.md)

[^pretrain-stability]: 16-pretrain-stability.md（《训练稳定性：loss spike、梯度裁剪与重启》全文，含「loss spike 的常见诱因」「稳定化手段」「预防优于抢救」「回滚与数据跳过」「监控指标」「延伸阅读」各节）
