---
type: Source
title: KV Cache：显存占用、压缩与复用（资料摘要）
description: 一份讲 KV cache 每 token 缓存公式、结构变体对缓存的影响、量化/驱逐/低秩压缩、分页管理与前缀缓存的资料。
tags:
  - KV cache
  - 显存占用
  - 推理优化
  - 前缀缓存
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:00:30+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:28+08:00
x-wiki-brain-content-hash: sha256:a3c3082f5a20072857ba9173dc9c8bfa99bd4ee29487c89356f2b0b19979be06
sources:
  - id: kv-cache-mem
    resource: /raw/09-arch-kv-cache.md
    title: 09-arch-kv-cache.md
---

# KV Cache：显存占用、压缩与复用（资料摘要）

# 资料信息

- 原始文件：`/raw/09-arch-kv-cache.md`，标题《KV Cache：显存占用、压缩与复用》[^kv-cache-mem]
- 作者、版本号、生效日期：原文未给出[^kv-cache-mem]
- 文档性质：架构/推理系统层面的说明性文章，含公式、量级估算、压缩手段分类与实践建议[^kv-cache-mem]

# 覆盖范围

## 讲了什么

- **KV cache 的动机**：自回归生成每步都要对全部历史做注意力，不缓存则第 t 步需重算前 t−1 个 token 的 K/V，总计算量按平方增长；缓存后每步成本降到线性，KV cache 因此是推理系统里最重要的数据结构，也是最主要的显存消耗者[^kv-cache-mem]
- **计算公式与量级**：单层单 token 字节数为 `2 × n_kv_heads × d_head × bytes_per_element`（系数 2 为 K、V 各一份）；整模型整批整序列为 `2 × L × n_kv × d_head × bytes × batch × seq_len`。取 L = 32、n_kv = 8、d_head = 128、FP16 时，单层单 token 约 4 KiB，整模型约 128 KiB/token；三万多 token 的单条请求约 4 GiB，并发 32 条则到百 GiB 量级[^kv-cache-mem]
- **成本结构结论**：KV cache 随 batch × 长度线性增长，权重是固定成本；短请求大并发时权重占主导，长请求大上下文时 KV 占主导，两者优化手段完全不同[^kv-cache-mem]
- **结构变体对缓存的影响**：MHA 的 n_kv = n_h，缓存最大；MQA 的 n_kv = 1，缓存降到 1/n_h 但有质量损失；GQA 的 n_kv 取 n_h 的 1/4 到 1/8，是当前主流折中；MLA 缓存低维潜在向量加一小段 RoPE 分量，压缩比更高但需推理框架支持吸收上投影。层数 L 与头维 d_head 也直接进公式，同样参数量下「层少头宽」与「层多头窄」的 KV 开销可能差不少[^kv-cache-mem]
- **压缩手段四类**：量化（FP16 降到 INT8/FP8 理论上省一半，K 对量化更敏感，可对 K 与 V 用不同精度）、驱逐与稀疏化（按累计注意力权重的 heavy hitter 类方法，或最近窗口加少量「注意力汇」位置）、低秩压缩（本质是 MLA 思路，属模型结构层面，不能事后加）、分页管理（把 KV 切成固定大小 page 按需分配、非连续存放，消除预留最大长度造成的内碎片，vLLM 的 PagedAttention 为代表，并使前缀共享成为可能）[^kv-cache-mem]
- **前缀缓存的收益边界**：收益来自省 prefill 计算而非省 decode；前缀越长、命中率越高收益越大，短前缀或低命中率时哈希与查表开销可能抵消收益；多轮对话天然适合，但上下文被截断、被重排或系统提示被改动时缓存失效；缓存本身占显存，需设容量与淘汰策略（常见是 LRU），命中率与容量是一对矛盾；分布式部署下缓存通常在单机内存/显存里，跨节点复用需额外传输[^kv-cache-mem]
- **常见误区**：以为有前缀缓存长对话就「免费」（历史 KV 仍在增长）；把 KV 量化当无损（低比特 KV 在长文检索、精确数字复述上最先出问题）；忽略碎片（按最大长度预分配会让显存利用率极低，分页管理往往比量化收益更直接）；只算权重不算 KV 就做容量规划（上线后 OOM 的常见原因）[^kv-cache-mem]
- **实践建议**：容量规划按「平均长度 + 峰值长度」两套参数各算一遍 KV 总量，取峰值做上限；上线后监控 KV 占用比例、前缀命中率、被驱逐的块数；命中率长期偏低时先检查系统提示与检索拼接方式是否稳定，再考虑加容量[^kv-cache-mem]

## 没讲什么

- 各压缩手段的精度损失数值、实现代价与实测口径：原文明确说详见《KV Cache 压缩：量化、驱逐与共享》一篇，本篇只交代它们与缓存公式的关系[^kv-cache-mem]
- 前缀共享的分块哈希、命中条件与多租户隔离，以及语义缓存那一支：原文指向《前缀缓存与语义缓存》一篇[^kv-cache-mem]
- 分页分配与写时复制的具体机制：原文指向《PagedAttention 与连续批处理》一篇[^kv-cache-mem]
- 具体框架的配置参数、显存容量上限、硬件型号、页码或条款编号：原文未给出[^kv-cache-mem]

## 相关页面

- [键值缓存（KV cache）](../concept/kv-cache.md)
- [KV Cache 压缩：量化、驱逐与共享](../concept/kv-cache-compression.md)
- [前缀缓存与语义缓存](../concept/prefix-caching.md)
- [PagedAttention 与连续批处理](../concept/paged-attention.md)
- [注意力结构变体](../concept/attention-variants.md)
- [KV Cache 容量规划](../procedure/kv-cache-capacity-planning.md)

## 延伸阅读（原文列出）

- Efficient Memory Management for Large Language Model Serving with PagedAttention
- Fast Transformer Decoding: One Write-Head is All You Need
- GQA: Training Generalized Multi-Query Transformer Models from Multi-Head Checkpoints
- H2O: Heavy-Hitter Oracle for Efficient Generative Inference of Large Language Models
- Efficiently Scaling Transformer Inference[^kv-cache-mem]

[^kv-cache-mem]: 09-arch-kv-cache.md（《KV Cache：显存占用、压缩与复用》）
