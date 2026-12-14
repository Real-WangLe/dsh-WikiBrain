---
type: Concept
title: 投机解码（Speculative Decoding）
description: 用便宜草稿先猜多个 token、目标模型一次前向并行验证的推理加速方法；收益取决于接受率、批大小与硬件带宽算力比，低并发低延迟场景最有效。
tags:
  - 推理加速
  - 投机解码
  - 草稿模型
  - 拒绝采样
  - 显存带宽
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:57:06+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:58:23+08:00
x-wiki-brain-content-hash: sha256:61133afcbb43cf13d1c9586688e0c5235dca2821c6534d1ee192a1831c0b2e86
sources:
  - id: spec-decoding
    resource: /raw/33-infer-speculative-decoding.md
    title: 33-infer-speculative-decoding.md
---

# 投机解码（Speculative Decoding）

## 现象

自回归解码每一步只产出一个 token，却要把整个模型的权重从显存读一遍；batch 较小时 GPU 算力大量闲置，瓶颈是显存带宽而不是浮点算力[^spec-decoding]。投机解码利用的正是这块闲置算力：先让便宜的草稿去猜几个 token，再让目标模型一次前向并行验证，一次前向最多吐出好几个 token[^spec-decoding]。

设草稿模型为 q、目标模型为 p、每轮草稿长度 γ。每一轮的动作是：草稿自回归生成 γ 个候选 token；目标模型对这 γ 个位置做一次前向，得到每个位置的 p 分布；从左到右逐个判定接受，遇到第一个拒绝就停；被接受的前缀作为输出，再从修正分布补采一个 token[^spec-decoding]。

加速比大致是「平均接受长度 ÷ (1 + 草稿的相对成本)」；理论天花板是每轮 1 + γ 个 token，实际通常落在每轮两到四个[^spec-decoding]。

## 可能原因

**正确性来自拒绝采样。** 直接「猜中就收、猜错就重来」会改变输出分布，等于换了一个模型。标准做法是拒绝采样：对草稿给出的 token x，以 min(1, p(x)/q(x)) 的概率接受；拒绝时从残差分布中重新采样，权重为 max(0, p−q) 并归一化[^spec-decoding]。这样得到的样本严格服从 p，输出分布与目标模型单独解码完全一致，这是它能用于生产的前提[^spec-decoding]。一旦加上贪心截断、top-k 截断或温度缩放，无偏性就需要重新推导，很多实现的隐性 bug 就在这里[^spec-decoding]。细节见[拒绝采样](../concept/speculative-decoding-rejection-sampling.md)。

**草稿从哪来，决定接受率。** 最直接的是独立小模型（同家族小号模型、蒸馏模型或专门训练的草稿头），要求分词器一致，否则要做对齐，既麻烦又掉接受率[^spec-decoding]。Medusa 在目标模型最后一层之上挂多个解码头，第 k 个头预测「往后第 k 个 token」，一轮并行得到多个候选，再用树状 attention 一次验证多条路径，不需要单独草稿模型，代价是要训练这些头且树验证带来额外计算与显存[^spec-decoding]。EAGLE 把草稿做在特征层，用目标模型的隐藏状态自回归预测下一个位置的隐藏特征再映射回 token 分布，同等草稿长度下接受率通常更高，是目前工程上常用的一类方案[^spec-decoding]。此外还有检索式草稿（prompt lookup，直接从上下文抄 n-gram）、层跳过、自投机等变体，适合特定负载，通用性弱但零训练成本[^spec-decoding]。各类方案对比见[草稿模型架构](../concept/speculative-decoding-draft-architectures.md)。

**收益条件有三条。** 第一是接受率，由草稿与目标分布的重合度决定：同家族小模型、领域微调过的草稿、低温或贪心解码接受率更高；高温采样、开放创作、草稿与目标领域错配时，接受率可能低到完全没有收益[^spec-decoding]。第二是批大小，batch 很小时 decode 是纯带宽受限，验证 γ 个位置的边际成本低、收益最大；batch 增大后算力饱和，验证本身要花时间，收益递减甚至可能为负，所以它更适合「低延迟、低并发」而不是高吞吐批处理[^spec-decoding]。第三是硬件与实现，算力与带宽之比较高的加速卡收益更明显，树状 attention、KV 回滚、与 CUDA Graph 的兼容性都会吃掉一部分理论收益[^spec-decoding]。

**工程上的隐性损耗。** 被拒绝的 token 对应的 KV 必须丢弃或回滚，块表要能截断到接受长度，否则后续 attention 会读到脏数据[^spec-decoding]。与量化叠加时草稿和目标要用一致的精度策略，否则接受率会异常下降，这是混合精度部署里很隐蔽的一类问题[^spec-decoding]。top-k 与 top-p 采样会破坏无偏性，若要保留必须相应修正采样过程，很多实现干脆限制在温度采样或贪心模式下使用[^spec-decoding]。

**评测不要只看平均加速比。** 要看不同任务（代码、数学、闲聊、结构化输出）的接受率分布、看 P99 延迟、看开启后显存是否够、批上限是否被迫下调；常见现象是平均延迟明显下降但 P99 反而变差，因为长尾请求接受率低，多付了草稿成本却没省下验证时间[^spec-decoding]。把投机解码当成「免费加速」是最大的误解——它用算力换算力，在算力已经饱和的部署里没有空间；另一个误解是接受率可以离线估完就一直用，实际上它随 prompt 分布漂移，需要在线监控并支持按流量切换开关[^spec-decoding]。

## 排查入口

- 正确性核对：接受/拒绝判定与残差重采样是否严格按 p 与 q 的比值执行 → [拒绝采样](../concept/speculative-decoding-rejection-sampling.md)
- 接受率偏低：先看草稿与目标是否同家族、分词器是否一致、精度策略是否统一 → [草稿模型架构](../concept/speculative-decoding-draft-architectures.md)
- 脏数据与回滚：被拒绝 token 的 KV 是否丢弃、块表能否截断到接受长度 → [KV 缓存](../concept/kv-cache.md)
- 理论收益被吃掉：树状 attention、KV 回滚与 CUDA Graph 的兼容性 → [CUDA Graph 与算子融合](../concept/cuda-graph-and-kernel-fusion.md)
- 上线前逐项确认：批大小与并发档位、精度一致性、P99 与显存余量 → [投机解码部署检查清单](../procedure/speculative-decoding-deployment-checklist.md)

[^spec-decoding]: 《投机解码：草稿模型、Medusa 与 EAGLE》（/raw/33-infer-speculative-decoding.md），「基本流程」「正确性：为什么必须拒绝采样」「草稿从哪来」「收益条件」「工程注意」「常见误区」各节。
