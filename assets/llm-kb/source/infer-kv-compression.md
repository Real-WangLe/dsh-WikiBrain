---
type: Source
title: KV Cache 压缩：量化粒度、驱逐与跨请求共享（资料摘要）
description: 一份讲 KV cache 压缩的资料：量化粒度与 K/V 非对称、误差逐步累积、H2O 与滑动窗口及 attention sink、低秩投影与 MLA、前缀缓存与分页共享、位置敏感性的评测方法与按风险递进的落地顺序。
tags:
  - 推理优化
  - KV Cache
  - 量化
  - 显存
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:47:21+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:33+08:00
x-wiki-brain-content-hash: sha256:9e58eb0d1367a953542d06abb3b0108c4b6e58a1791845d5d2541f24b44d84ce
sources:
  - id: infer-kv-compression
    resource: /raw/35-infer-kv-compression.md
    title: 35-infer-kv-compression.md
---

# KV Cache 压缩：量化粒度、驱逐与跨请求共享（资料摘要）

# 资料信息

这份资料围绕「长上下文与高并发下 KV cache 吃满显存」这一问题，梳理了 KV cache 压缩的主要技术路线：量化、驱逐、低秩投影、跨请求共享，以及配套的评测方法与落地顺序。

原文未给出作者、版本号与生效日期[^infer-kv-compression]。从内容看属于工程经验型综述，而不是带条款编号的规范文档，因此本页只记录原文明确写出的事实与判断，不补写数值[^infer-kv-compression]。

原文的基本判断是：一个请求的 KV 大小正比于「层数 × 头数 × 头维度 × 序列长度」，上下文到几十 K 时，KV 可能比模型权重还大；因此 KV 压缩成为「不加卡的前提下提高并发或上下文长度」的主要手段，代价是质量损失与实现复杂度[^infer-kv-compression]。

# 覆盖范围

## 讲了什么

**量化**：量化粒度常见四档——整张量一个缩放因子（最省、最粗）、按通道或按头、按 token、按分组（每几十个元素一组）；分组越细精度越好，元数据开销越大[^infer-kv-compression]。第二个选择是不对称性：key 的通道间方差大、少数通道幅值极高，value 的 token 间方差大，因此实践中常见「K 按通道、V 按 token」的组合方案，2bit 场景尤其如此[^infer-kv-compression]。误差累积是 KV 量化特有的问题：权重只在前向时读一次，KV 却会在之后每一步被反复读取并参与 attention，早期 token 的量化误差会污染后续所有步，层与层之间还会叠加；经验上 8bit KV 基本无损，4bit 需要分组与非对称量化，2bit 必须配合离群值处理或残差修正，且长上下文下退化明显[^infer-kv-compression]。这些内容指向 [KV Cache 压缩](../concept/kv-cache-compression.md) 与 [KV Cache](../concept/kv-cache.md) 两页。

**驱逐与压缩**：注意力是稀疏的，少数 token 承担了大部分注意力权重。H2O（Heavy Hitter Oracle）给每个 token 累计注意力分数，每步保留分数最高的一批「重击者」加上最近若干 token，其余淘汰；它在固定预算下能撑更长的上下文，但依赖「历史注意力可预测未来」的假设，遇到需要回看中间细节的任务（多跳检索、精确引用、代码定位）会掉分[^infer-kv-compression]。滑动窗口只保留最近一段 token，简单、可实现为固定大小环形缓冲，但会彻底忘掉开头；有研究指出序列最前面几个 token 常充当 attention sink（吸收多余注意力），保留它们能显著稳定长流式生成，这也是不少滑动窗口实现会额外保留开头几个 token 的原因[^infer-kv-compression]。低秩投影把 KV 投影到低维子空间：有的模型在训练阶段就改用多头潜在注意力（Multi-head Latent Attention, MLA），把 KV 压成低秩潜向量，属结构级压缩，效果最好但要求重训；后训练方案（对 KV 做低秩分解、跨层共享）可在已有模型上做，压缩比与质量都要打折[^infer-kv-compression]。还有 token 合并、摘要式压缩等做法，压缩率更高，但破坏了「可逐 token 对齐、可回滚」的性质，调试与缓存共享都会变难[^infer-kv-compression]。这部分与 [注意力变体（MHA/MQA/GQA/MLA）](../concept/attention-variants.md) 相关。

**跨请求共享**：真正零损失的压缩是「不重复存」。前缀缓存把多个请求共有的前缀 KV 只存一份，分页机制让多个请求的块表指向同一批物理块，用引用计数管理生命周期；多轮对话、并行采样、beam search、共享长系统提示都是天然的高共享场景[^infer-kv-compression]。前提是 token 序列完全一致：模板差一个空格、工具定义顺序变了、系统提示里插了时间戳，都会让后续块全部失效——因此要把稳定的内容放前面，把易变的放最后[^infer-kv-compression]。详见 [前缀缓存](../concept/prefix-caching.md) 与 [PagedAttention](../concept/paged-attention.md)。

**评测方法**：固定显存预算，比较质量、压缩比、延迟三件套，缺一不可；任务上至少覆盖长文检索、多文档摘要、多跳问答、代码库级理解[^infer-kv-compression]。要专门看位置敏感性：驱逐策略往往对序列中段不友好，而多数检索评测把关键信息放在开头或结尾，容易高估效果，建议把关键信息随机放到不同深度各测一遍[^infer-kv-compression]。工程指标要测：压缩后每 token 输出时间（Time Per Output Token, TPOT）是否真的下降（解压与重组的开销可能吃掉收益）、批上限提高了多少、P99 是否稳定、以及开启压缩后是否引入新的失败模式（比如长文末尾重复）[^infer-kv-compression]。

**实践建议**：按风险从低到高推进——先开前缀缓存（无损），再上 8bit KV（几乎无损），然后评估 4bit KV 与滑动窗口，最后才考虑驱逐或低秩；任何一步都要用真实流量回归，而不是只看公开榜单[^infer-kv-compression]。原文的经验判断是：多数团队靠前缀缓存与 8bit KV 就能拿到大部分收益，驱逐类方法在长上下文问答上的质量代价往往超出它省下的显存价值[^infer-kv-compression]。这条顺序被整理成 [KV 压缩落地上线流程](../procedure/kv-compression-rollout.md)。

**常见误区**：一是以为「压缩比越高越好」，压缩比是手段，服务目标是在给定质量下的并发与上下文能力；二是把 KV 量化当成权重量化来调——两者误差传播路径完全不同，权重能量化到 4bit 不代表 KV 也能[^infer-kv-compression]。

## 没讲什么

原文未给出任何具体模型上的实测数字、显存节省比例、加速倍数或基准分数，只给了 8bit / 4bit / 2bit 三档的定性结论[^infer-kv-compression]。原文也未给出各方法的实现代码、算子细节、显存计算公式与推荐的分组大小取值，只说明按分组是「每几十个元素一组」[^infer-kv-compression]。原文未给出 H2O 的预算比例、滑动窗口长度、attention sink 保留的 token 个数等具体参数[^infer-kv-compression]。文末的延伸阅读列出五篇文献（H2O、Attention Sinks、KIVI、DeepSeek-V2、PagedAttention），但原文未给出它们的出处链接与发表信息[^infer-kv-compression]。

[^infer-kv-compression]: 35-infer-kv-compression.md 全文（KV Cache 压缩：量化、驱逐与共享）
