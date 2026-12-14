---
type: Source
title: 投机解码：草稿模型、Medusa 与 EAGLE（资料摘要）
description: 一份讲投机解码基本流程、拒绝采样无偏性、草稿来源（独立小模型/Medusa/EAGLE/检索式）、收益条件与工程注意事项的资料。
tags:
  - 投机解码
  - 推理加速
  - 草稿模型
  - 拒绝采样
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:57:06+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:01:02+08:00
x-wiki-brain-content-hash: sha256:925b9be06ffc949a0cdd76d1f073d227b6a2b79b9f089c5a7d19117656fe3ac4
sources:
  - id: spec-decoding
    resource: /raw/33-infer-speculative-decoding.md
    title: 33-infer-speculative-decoding.md
---

# 投机解码：草稿模型、Medusa 与 EAGLE（资料摘要）

# 资料信息

- 资料标题：投机解码：草稿模型、Medusa 与 EAGLE[^spec-decoding]
- 原始文件：`/raw/33-infer-speculative-decoding.md`[^spec-decoding]
- 版本、作者、生效日期：原文未给出[^spec-decoding]
- 资料性质：面向工程实践的综述性说明，含基本流程、正确性论证思路、草稿来源分类、收益条件与工程注意事项[^spec-decoding]

# 覆盖范围

## 讲了什么

**问题背景**：自回归解码每步只产出一个 token，却要把整个模型权重从显存读一遍；batch 较小时 GPU 算力大量闲置，瓶颈是显存带宽而非浮点算力。投机解码正是用这块闲置算力换取更少的串行步数[^spec-decoding]。

**基本流程**：设草稿模型为 q、目标模型为 p、每轮草稿长度为 γ。每轮先由草稿自回归生成 γ 个候选 token，目标模型对这 γ 个位置做一次前向得到各位置的 p 分布，从左到右逐个判定接受、遇到第一个拒绝即停止，被接受的前缀作为输出，再从修正分布补采一个 token[^spec-decoding]。加速比大致为「平均接受长度 ÷ (1 + 草稿的相对成本)」，理论上限是每轮 1 + γ 个 token，实际通常落在每轮两到四个[^spec-decoding]。详见 [投机解码](../concept/speculative-decoding.md)。

**正确性**：直接「猜中就收、猜错就重来」会改变输出分布，等于换了一个模型；标准做法是拒绝采样——对草稿给出的 token x 以 min(1, p(x)/q(x)) 的概率接受，拒绝时从权重为 max(0, p−q) 并归一化的残差分布中重新采样，可证明样本严格服从 p[^spec-decoding]。资料特别指出：一旦加入贪心截断、top-k 截断或温度缩放，无偏性需重新推导，很多实现的隐性 bug 就在这里[^spec-decoding]。详见 [投机解码的拒绝采样与无偏性](../concept/speculative-decoding-rejection-sampling.md)。

**草稿来源**：最直接的是独立小模型（同家族小号模型、蒸馏模型或专门训练的草稿头），要求分词器一致，否则要做对齐，既麻烦又掉接受率；Medusa 在目标模型最后一层之上挂多个解码头，第 k 个头预测「往后第 k 个 token」，一轮并行得到多个候选，再用树状 attention 一次验证多条路径，不需要单独草稿模型，代价是要训练这些头且树验证带来额外计算与显存；EAGLE 把草稿做在特征层，用目标模型隐藏状态自回归预测下一位置的隐藏特征再映射回 token 分布，同等草稿长度下接受率通常更高，是目前工程上常用的一类方案；此外还有检索式草稿（prompt lookup，直接从上下文抄 n-gram）、层跳过、自投机等变体，适合特定负载，通用性弱但零训练成本[^spec-decoding]。详见 [投机解码的草稿架构](../concept/speculative-decoding-draft-architectures.md)。

**收益条件**：一是接受率，由草稿与目标分布的重合度决定，同家族小模型、领域微调过的草稿、低温或贪心解码接受率更高，高温采样、开放创作、草稿与目标领域错配时可能低到完全没有收益；二是批大小，batch 很小时 decode 是纯带宽受限、验证 γ 个位置的边际成本低，收益最大，batch 增大后算力饱和、验证本身要花时间，收益递减甚至可能为负，因此更适合「低延迟、低并发」而非高吞吐批处理；三是硬件与实现，算力与带宽之比较高的加速卡收益更明显，树状 attention、KV 回滚、与 CUDA Graph 的兼容性都会吃掉一部分理论收益[^spec-decoding]。

**工程注意**：被拒绝 token 对应的 KV 必须丢弃或回滚，块表要能截断到接受长度，否则后续 attention 会读到脏数据；与量化叠加时草稿和目标要用一致的精度策略，否则接受率会异常下降；top-k 与 top-p 采样会破坏无偏性，若要保留必须相应修正采样过程，很多实现干脆限制在温度采样或贪心模式下使用；评测不要只看平均加速比，要看不同任务（代码、数学、闲聊、结构化输出）的接受率分布、P99 延迟、开启后显存是否够与批上限是否被迫下调，常见现象是平均延迟明显下降但 P99 反而变差[^spec-decoding]。落地检查项见 [投机解码部署检查清单](../procedure/speculative-decoding-deployment-checklist.md)，KV 回滚相关背景见 [KV Cache](../concept/kv-cache.md)，与图捕获的兼容性见 [CUDA Graph 与算子融合](../concept/cuda-graph-and-kernel-fusion.md)。

**常见误区**：把投机解码当成「免费加速」是最大的误解——它用算力换算力，在算力已经饱和的部署里没有空间；另一个误解是接受率可以离线估完就一直用，实际上它随 prompt 分布漂移，需要在线监控并支持按流量切换开关[^spec-decoding]。

## 没讲什么

- 未给出任何具体模型型号、参数量、加速比实测数值或基准测试环境[^spec-decoding]。
- 未给出 γ 的推荐取值、草稿头训练细节、树状 attention 的具体实现方案[^spec-decoding]。
- 未给出接受率、P99 延迟的监控阈值或告警口径[^spec-decoding]。
- 延伸阅读仅列出四篇论文标题（Fast Inference from Transformers via Speculative Decoding、Accelerating Large Language Model Decoding with Speculative Sampling、Medusa、EAGLE），未展开内容[^spec-decoding]。

[^spec-decoding]: 33-infer-speculative-decoding.md（`/raw/33-infer-speculative-decoding.md`）
