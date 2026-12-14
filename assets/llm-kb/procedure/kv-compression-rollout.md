---
type: Procedure
title: KV Cache 压缩上线顺序与评测检查清单
description: 按风险从低到高推进 KV 压缩：先前缀缓存、再 8bit KV、然后 4bit KV 与滑动窗口、最后驱逐或低秩，并用固定显存预算下的质量/压缩比/延迟三件套与位置敏感性做真实流量回归。
tags:
  - KV Cache
  - 压缩
  - 上线流程
  - 评测
  - 推理优化
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:47:21+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:22+08:00
x-wiki-brain-content-hash: sha256:d44bfdc392eb3ee42b6fdedad890a4c16db01c27edd7b746520583694c057126
sources:
  - id: infer-kv-compression
    resource: /raw/35-infer-kv-compression.md
    title: 35-infer-kv-compression.md
---

# KV Cache 压缩上线顺序与评测检查清单

本页把 [KV Cache 压缩](../concept/kv-cache-compression.md) 的手段按风险排序，并给出每一步上线前必须补齐的评测项。前提判断是：长上下文与高并发把 KV cache 推成显存的主要消费者，单个请求的 KV 大小正比于「层数 × 头数 × 头维度 × 序列长度」，上下文到几十 K 时可能比模型权重还大[^infer-kv-compression]。因此压缩的目标是「不加卡的前提下提高并发或上下文长度」，必须接受质量损失与实现复杂度的代价[^infer-kv-compression]。

已知 [KV Cache](../concept/kv-cache.md) 的基本结构，以及 [Attention 变体](../concept/attention-variants.md) 中结构级压缩（如 MLA）的差别，有助于判断某个方案是结构级还是后训练级[^infer-kv-compression]。

# 适用条件

- 需要在现有卡数下提高并发数或上下文长度，且已确认 KV cache 是显存主要消费者[^infer-kv-compression]。
- 能拿到真实流量做回归；只看公开榜单不足以支撑上线决策[^infer-kv-compression]。
- 容量侧已做过预算测算，知道要压多少才够用，参见 [KV Cache 容量规划](../procedure/kv-cache-capacity-planning.md)。
- 通用上线核对项参见 [缓存上线检查清单](../procedure/cache-deployment-checklist.md)；若本次同时涉及权重量化，另见 [量化上线检查清单](../procedure/quantization-deployment-checklist.md)[^infer-kv-compression]。

# 步骤

1. 先开 [前缀缓存](../concept/prefix-caching.md)。它是无损方案，把多个请求共有的前缀 KV 只存一份，靠分页机制让多个请求的块表指向同一批物理块，用引用计数管理生命周期[^infer-kv-compression]。
2. 在开前缀缓存之前/同时核对 token 序列一致性：模板、工具定义顺序、系统提示里插入的时间戳都会让后续块全部失效；把稳定内容放前面、易变内容放最后[^infer-kv-compression]。
3. 确认高共享场景是否覆盖到位：多轮对话、并行采样、beam search、共享长系统提示都是天然的高共享场景[^infer-kv-compression]。
4. 上 8bit KV 量化。经验上 8bit KV 基本无损[^infer-kv-compression]。
5. 选定量化粒度：整张量一个缩放因子最省最粗，其余为按通道或按头、按 token、按分组（每几十个元素一组），分组越细精度越好但元数据开销越大[^infer-kv-compression]。
6. 选定不对称策略：key 通道间方差大、少数通道幅值极高，value 的 token 间方差大，实践中常见「K 按通道、V 按 token」的组合[^infer-kv-compression]。
7. 评估 4bit KV。4bit 需要分组与非对称量化配合[^infer-kv-compression]。
8. 评估滑动窗口。它可实现为固定大小环形缓冲，但会彻底忘掉开头；建议额外保留序列最前面几个 token（attention sink），以稳定长流式生成[^infer-kv-compression]。
9. 最后才考虑驱逐类方法与低秩投影。H2O 按累计注意力分数保留「重击者」加最近若干 token，依赖「历史注意力可预测未来」的假设；低秩投影中，训练期改用 MLA 属结构级压缩、效果最好但要求重训，后训练低秩分解/跨层共享压缩比与质量都要打折[^infer-kv-compression]。
10. 固定显存预算，同时比较质量、压缩比、延迟三件套，缺一不可[^infer-kv-compression]。
11. 任务覆盖至少包含：长文检索、多文档摘要、多跳问答、代码库级理解[^infer-kv-compression]。
12. 做位置敏感性测试：把关键信息随机放到不同深度各测一遍，因为驱逐策略往往对序列中段不友好，而多数检索评测把关键信息放在开头或结尾，容易高估效果[^infer-kv-compression]。
13. 测工程指标：压缩后每 token 输出时间（TPOT）是否真的下降（解压与重组开销可能吃掉收益）、批上限提高了多少、P99 是否稳定[^infer-kv-compression]。
14. 检查是否引入新的失败模式，例如长文末尾重复[^infer-kv-compression]。
15. 用真实流量回归，而不是只看公开榜单；每一步都要单独回归，不合格就退回上一步的方案[^infer-kv-compression]。

# 注意

- 误差累积是 KV 量化特有的问题：权重只在前向时读一次，KV 却会在之后每一步被反复读取并参与 attention，早期 token 的量化误差会污染后续所有步，层与层之间还会叠加。相应地 2bit 必须配合离群值处理或残差修正，且长上下文下退化明显[^infer-kv-compression]。
- 不要把 KV 量化当成权重量化来调：两者误差传播路径完全不同，权重能量化到 4bit 不代表 KV 也能[^infer-kv-compression]。
- 压缩比是手段不是目标，服务目标是在给定质量下的并发与上下文能力[^infer-kv-compression]。
- token 合并、摘要式压缩压缩率更高，但破坏了「可逐 token 对齐、可回滚」的性质，调试与缓存共享都会变难，谨慎纳入上线路径[^infer-kv-compression]。
- 多数团队的实际情况是：前缀缓存与 8bit KV 就能拿到大部分收益，驱逐类方法在长上下文问答上的质量代价往往超出它省下的显存价值[^infer-kv-compression]。
- 原文未给出各项压缩方案的具体压缩比数值与阈值，本页不列具体数字，落地时以自有流量测得的为准。

[^infer-kv-compression]: 35-infer-kv-compression.md《KV Cache 压缩：量化、驱逐与共享》，章节「量化的粒度与误差累积」「驱逐与压缩」「跨请求共享」「评测方法」「实践建议」「常见误区」
