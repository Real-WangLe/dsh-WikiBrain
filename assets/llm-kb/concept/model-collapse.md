---
type: Concept
title: 模型自噬与多样性坍塌
description: 用模型自己的输出继续训练会反复强化高概率模式、削掉分布尾部，形成模型自噬；纯合成且无真实数据锚定的循环里尤其明显。
tags:
  - 合成数据
  - 模型自噬
  - 多样性坍塌
  - 数据重复
  - 预训练
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:10:31+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:11+08:00
x-wiki-brain-content-hash: sha256:7335f386842e196d94ff8120b9ddce22ead7e66408ea44459c0d8213b7d0c55a
sources:
  - id: synth-data-repetition
    resource: /raw/17-pretrain-synthetic-data.md
    title: 17-pretrain-synthetic-data.md
---

# 模型自噬与多样性坍塌

## 现象

- 输出变得模板化、细节丢失，错误被当成事实继承下去[^synth-data-repetition]。
- 同质化：合成数据往往共享同一套句式与论证结构，模型能力看起来提升，实际泛化变差[^synth-data-repetition]。
- 错误放大：生成模型自信编造的内容一旦进入训练集，后续模型会以更高置信度复述它，且难以溯源[^synth-data-repetition]。
- 这些现象的共同底层是分布收窄：高概率模式被反复强化，分布尾部被削掉[^synth-data-repetition]。

## 可能原因

- 用模型自己的输出继续训练，即「模型自噬」（model collapse）；几轮之后即出现上述退化[^synth-data-repetition]。
- 纯合成、无真实数据锚定的循环里尤其明显；缺少真实数据把分布拉回原状是退化的关键条件[^synth-data-repetition]。
- 合成数据的来源本身也影响退化速度：强模型生成（蒸馏）、改写与回译、程序化构造、自举式自我对话与自我批判各有不同的正确性信号强度，其中程序化构造自带执行或求解器校验，质量上限较高[^synth-data-repetition]。
- 具体在第几轮、以多大比例混入合成数据会触发坍塌，原文未给出数值阈值[^synth-data-repetition]。

## 排查入口

1. 检查训练配比：是否混入足量真实数据，是否保留多来源、多模型生成，而不是单一模型的自产自销[^synth-data-repetition]。
2. 做去重与多样性度量，把同质化当作可观测指标而不是主观感受[^synth-data-repetition]。
3. 观察模型对重复内容的记忆程度：可用成员推断类指标或逐样本 loss 分布，若某批样本 loss 异常低，说明它已被记住[^synth-data-repetition]。
4. 建立可追溯链条：为每条合成数据记录生成模型、生成时间、提示模板版本与来源语料，出问题时才能定位污染源；对外发布时明确标注合成比例[^synth-data-repetition]。
5. 注意合规面：用某个模型生成的内容去训练另一个模型，可能触及原模型的服务条款；用受版权文本改写出的数据，其衍生性质也不清晰[^synth-data-repetition]。

相关页面：合成数据的来源、收益与风险见 [合成数据与数据重复：收益、风险与检测](../source/synthetic-data-repetition.md)；合成数据本身的定义与使用方式见 [合成数据](../concept/synthetic-data.md)。

[^synth-data-repetition]: 17-pretrain-synthetic-data.md，「风险：自噬与多样性坍塌」「数据重复：收益递减」「合规与可追溯」「合成数据的主要来源」各节。
