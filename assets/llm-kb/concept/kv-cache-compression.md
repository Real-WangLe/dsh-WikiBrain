---
type: Concept
title: KV Cache 压缩：量化、驱逐与低秩
description: 把 KV 从 FP16 降到低比特、按注意力权重或窗口驱逐 token、以及用低秩投影压缩 K/V 三类手段的收益与代价；补充量化粒度与 K/V 非对称、误差随解码步与层累积、驱逐对长文问答的掉分、与分页管理及前缀共享的关系，以及长上下文评测要点。
tags:
  - KV Cache
  - 显存优化
  - 量化
  - 推理服务
  - PagedAttention
  - 分页管理
  - 精度评估
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:00:30+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:50:24+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:59:01+08:00
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:47:21+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:08+08:00
  - by: human:reviewer
    at: 2026-12-14T13:56:42+08:00
x-wiki-brain-content-hash: sha256:9e04c21009495c6078f64b1df0392dbefcd47475271ae1ba10d201b77b834216
sources:
  - id: infer-kv-compression
    resource: /raw/35-infer-kv-compression.md
    title: 35-infer-kv-compression.md
  - id: infer-quant
    resource: /raw/34-infer-quantization.md
    title: 34-infer-quantization.md
  - id: infer-paged-attn
    resource: /raw/32-infer-paged-attention.md
    title: 32-infer-paged-attention.md
  - id: kv-cache-mem
    resource: /raw/09-arch-kv-cache.md
    title: 09-arch-kv-cache.md
---

# KV Cache 压缩：量化、驱逐与低秩

## 现象

自回归生成每步都要对全部历史做注意力；KV cache 把 K/V 留下来复用，把每步成本从平方降到线性，代价是它成为推理系统最主要的显存消耗者，很多「长上下文跑不动」本质是 KV 装不下[^kv-cache-mem]。每层每 token 的字节数为 `2 × n_kv_heads × d_head × bytes_per_element`，整模型整批总量为 `2 × L × n_kv × d_head × bytes × batch × seq_len`[^kv-cache-mem]。按原文算例 L=32、n_kv=8、d_head=128、FP16：单层单 token 约 4 KiB，整模型约 128 KiB/token，三万多 token 的单请求约 4 GiB，并发 32 条即到百 GiB 量级[^kv-cache-mem]。

KV 随 batch × 长度线性增长，而权重是固定成本；长请求、大上下文时 KV 占主导[^kv-cache-mem]。原文亦指出，KV 大小正比于「层数 × 头数 × 头维度 × 序列长度」，上下文到几十 K 时可能比模型权重还大[^infer-kv-compression]。

分页管理与压缩解决两个不同问题：分页管「KV 怎么放」，压缩管「KV 还能压多少」。朴素实现按最大序列长度预分配，论文实测部分负载下真正用于存 KV 的显存不到分配量的一半[^infer-paged-attn]。PagedAttention 把 KV 切成固定大小的块（常见 16 或 32 个 token 一块），按需分配、按块表 gather，不再要求物理连续；块大小常见取值 16 到 64，间接寻址开销通常只有个位数百分比[^infer-paged-attn]。

## 可能原因

压缩 KV 的手段常归为四类，但分页管理严格说不属于压缩：它减少的是预分配与碎片浪费，而不是每 token 的 KV 字节数[^kv-cache-mem][^infer-paged-attn]。

1. **量化**：把 KV 从 FP16 降到 INT8/FP8，理论省一半；更激进的做法对 K 与 V 采用不同精度[^kv-cache-mem]。量化粒度为四档：整张量一个缩放因子（最省最粗）、按通道或按头、按 token、按分组（每几十个元素一组）；分组越细精度越好，元数据开销越大[^infer-kv-compression]。K 与 V 分布不同：K 通道间方差大、少数通道幅值极高，V 的 token 间方差大，实践中常见「K 按通道、V 按 token」的非对称组合，2bit 场景尤其如此[^infer-kv-compression]。
2. **驱逐与稀疏化**：只保留「重要」token 的 KV，如按累计注意力权重筛（heavy hitter 类），或保留最近窗口加少量「注意力汇」位置；省显存明显，但长文精确检索会退化[^kv-cache-mem]。原文提醒，驱逐类方法在长上下文问答上的质量代价往往超出它省下的显存价值[^infer-kv-compression]。
3. **低秩压缩**：本质是 MLA 的思路，用投影把 K/V 压到低维，属于模型结构层面的方案，不能事后加[^kv-cache-mem]。
4. **分页管理（放置，不是压缩）**：固定大小块、按需分配、块表间接寻址，消除预留最大长度造成的内碎片，并使前缀共享成为可能[^infer-paged-attn]。共享形式包括同一 prompt 的多次采样、beam search 分支、多轮对话历史，写时复制[^infer-paged-attn]。

**误差会随解码步与层累积。** 权重只在前向时读一次，KV 却会在之后每一步被反复读取并参与 attention，早期 token 的量化误差会污染后续所有步，层与层之间还会叠加；经验上 8bit KV 基本无损，4bit 需要分组与非对称量化，2bit 必须配合离群值处理或残差修正，且长上下文下退化明显[^infer-kv-compression]。

**KV 量化与权重量化解耦。** 量化按对象分，记法通常是「权重比特 + 激活比特」：W4A16 表示权重 4bit、激活 16bit（weight-only），W8A8 表示两者都 8bit；还有一类只针对 KV cache 的量化，与权重解耦、单独调参[^infer-quant]。FP8（E4M3/E5M2）是新卡上 KV 量化的常见落点，显存只降到一半[^infer-quant]。结构变体本身也在改公式系数：MHA 的 n_kv = n_h，MQA 降到 1，GQA 取 1/4 到 1/8，MLA 缓存低维潜在向量加一小段 RoPE 分量[^kv-cache-mem]；取舍见 [注意力结构变体](../concept/attention-variants.md)，缓存账目见 [KV Cache](../concept/kv-cache.md)。

## 排查入口

1. **先算账再选手段**：按「平均长度 + 峰值长度」各算一遍 KV 总量，取峰值做上限[^kv-cache-mem]。
2. **先查碎片，再谈量化**：分页管理往往比量化更直接[^infer-paged-attn]，见 [PagedAttention](../concept/paged-attention.md)。
3. **量化按真实任务验证**：困惑度对中小幅退化不敏感，应做任务指标、长尾能力与长上下文表现的分层评估，并用同一批 prompt 做 fp16 与量化版的配对比较，看分差分布而非均值[^infer-quant]。长上下文检索还受信息位置影响，评测需覆盖不同位置，另见 [Lost in the Middle](../concept/lost-in-the-middle.md)。
4. **区分「压缩」与「复用」**：前缀缓存只省 prefill、不省 decode，历史 KV 仍在增长，缓存本身也要占显存并设淘汰策略[^kv-cache-mem]，见 [前缀缓存](../concept/prefix-caching.md)。
5. **上线后监控**：观察 KV 占用比例、前缀命中率、被驱逐块数；命中率长期偏低先查系统提示与检索拼接是否稳定[^kv-cache-mem]。
6. **调度与压缩一起看**：连续批处理受空闲 KV 块数约束，显存不足要有抢占策略；丢 KV 重算适合短序列，换到 CPU 受 PCIe 带宽限制[^infer-paged-attn]。
7. **校准集覆盖真实流量**：语言、长度、领域，是否含大量代码或表格[^infer-quant]。
8. **确认 kernel 支持，压测口径要全**：同时看吞吐、TTFT 与 TPOT，不要只看省了多少显存[^infer-quant]。
9. **保留回退路径**：影子流量对比、一键切回高精度，并做逐层敏感度分析[^infer-quant]；具体灰度节奏按 [KV 压缩上线流程](../procedure/kv-compression-rollout.md) 执行[^infer-kv-compression]。
10. **先排除误区**：「4bit 无损」是营销话术，「量化后一定更快」也不成立[^infer-quant]；「压缩比越高越好」同样是误区，目标是给定质量下的并发与上下文能力，且 KV 量化不能照权重量化的经验来调[^infer-kv-compression]。

长上下文下 KV 与权重的显存分摊见 [长上下文服务的显存](../concept/long-context-serving-memory.md)；量化路线见 [模型量化](../concept/model-quantization.md)，评估方法见 [量化精度评估](../concept/quantization-precision-evaluation.md)。

[^kv-cache-mem]: 09-arch-kv-cache.md，《KV Cache：显存占用、压缩与复用》——计算公式与量级、结构变体、压缩手段与复用误区各节。
[^infer-paged-attn]: 32-infer-paged-attention.md，《PagedAttention 与连续批处理》——朴素实现的浪费、分页块表、连续批处理与抢占各节。
[^infer-quant]: 34-infer-quantization.md，《量化：GPTQ、AWQ、FP8 与 INT4 的精度权衡》——量化对象与记法、精度评估、实践建议与常见误区各节。
[^infer-kv-compression]: 35-infer-kv-compression.md，《KV Cache 压缩：量化、驱逐与共享》——量化粒度与误差累积、驱逐与压缩、常见误区各节。
