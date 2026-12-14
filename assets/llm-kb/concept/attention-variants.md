---
type: Concept
title: 注意力变体：MHA / MQA / GQA / MLA
description: 通过减少 KV 头数（MQA、GQA）或把 K/V 联合压缩到低维潜向量（MLA）来降低 KV 成本的四种注意力组织方式，以及各自的代价与选型判断；并补充 GQA 与 FlashAttention 配合时多个查询头共享键值头、不需要复制键值。
tags:
  - 注意力机制
  - KV cache
  - 推理优化
  - 模型架构
  - FlashAttention
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:46:03+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:00:30+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T15:00:15+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:57:58+08:00
  - by: human:reviewer
    at: 2026-12-14T15:16:17+08:00
x-wiki-brain-content-hash: sha256:d2f195c20bbbb9622aa9b9b07c195e878d9565471657bb3cfa17ab26bea3c8e8
sources:
  - id: flashattention-io-aware
    resource: /raw/83-entity-flashattention.md
    title: 83-entity-flashattention.md
  - id: kv-cache-mem
    resource: /raw/09-arch-kv-cache.md
    title: 09-arch-kv-cache.md
  - id: attn-variants
    resource: /raw/02-arch-attention-variants.md
    title: 02-arch-attention-variants.md
---

# 注意力变体：MHA / MQA / GQA / MLA

## 现象

这四种变体针对的是同一个矛盾：推理时键值缓存（KV cache）既占显存又占带宽，而解码阶段是典型的访存瓶颈。它们改变的是 key/value 头的数量与组织方式，本质是在「表达质量」与「每 token 的访存量」之间做权衡；选错变体，长上下文与高并发的成本曲线会完全不同[^attn-variants]。

标准多头注意力（MHA）有 n_h 个独立的头，每个头有自己的 Q/K/V 投影。生成第 t 个 token 时要读入全部历史 K/V，因此每层每 token 的缓存量约为 2 × n_h × d_head × 字节数。原文给出的算例：32 层、32 头、每头 128 维、FP16 时，单层单 token 约 16 KiB，整模型每 token 约 512 KiB；三万多 token 的上下文，单条请求的 KV cache 就到十几 GiB 量级[^attn-variants]。

更关键的是解码阶段的算术强度很低：每读一个权重或缓存元素只做很少的乘加，GPU 算力大量闲置，时间主要花在把 KV 从显存搬到片上。因此减少 KV 的读写量，往往比减少浮点运算数更能提升吞吐[^attn-variants]。

把同一笔账写成通用公式更便于比较：每层每 token 的 KV cache 字节数为 `2 × n_kv_heads × d_head × bytes_per_element`（系数 2 是 K 和 V 各一份），整模型整批整序列的总量为 `2 × L × n_kv × d_head × bytes × batch × seq_len`[^kv-cache-mem]。取 L = 32、n_kv = 8、d_head = 128、FP16 时，单层单 token 约 4 KiB，整模型约 128 KiB/token；三万多 token 的单条请求约 4 GiB，若并发 32 条，量级直接到百 GiB[^kv-cache-mem]。与上面的 MHA 算例对照可见，n_kv 从 32 降到 8，每 token 缓存量正好按比例降到四分之一——这正是长上下文服务普遍采用 GQA 的直接原因[^kv-cache-mem]。

除 n_kv 之外，层数 L 和头维 d_head 也直接进公式。这就是为什么同样参数量下，「层少头宽」与「层多头窄」的 KV 开销可能差不少[^kv-cache-mem]。

## 可能原因

四种变体的差异来自它们各自削减 KV 成本的手段，以及由此引入的代价。

- **MQA（Multi-Query Attention，多查询注意力）**：把 K/V 头数压到 1，所有 query 头共用同一组。KV cache 直接降到约 1/n_h，解码带宽瓶颈大幅缓解，解码吞吐可提升数倍。代价是表达能力下降：质量通常有可感知的损失，训练也更易不稳定，往往需要更保守的初始化和学习率。MQA 在追求极致解码速度、或显存极度受限的部署里仍有一席之地[^attn-variants]。
- **GQA（Grouped-Query Attention，分组查询注意力）**：把 n_h 个 query 头分成 G 组，每组共享一组 KV，即 n_kv = G。G = n_h 时退化为 MHA，G = 1 时退化为 MQA，常见取值是 n_h 的四分之一到八分之一[^attn-variants]。GQA 还有一个很实用的性质：可以从已训练好的 MHA 检查点「继续训练」得到——把同组的 KV 头做平均池化作为初始化，再用少量 token 继续训练，成本远低于从头训练，这也是它在开源模型里迅速普及的原因之一[^attn-variants]。
- **MLA（Multi-head Latent Attention，多头潜在注意力）**：不减少头的数量，而是把每层的 K/V 联合投影到一个低维潜在向量 c，缓存里只存这个低维潜向量与一小段携带位置信息的 key 分量，不存完整的 K/V，推理时再上投影还原。由于 c 的维度远小于 n_h × d_head，缓存可以压得很小，同时保留多头的表达空间[^attn-variants]。

MLA 的难点在位置编码：旋转位置编码（RoPE）会作用在 K 上，直接压缩会破坏位置信息。MLA 的做法是把 K 拆成两部分——一小段携带 RoPE 的分量，和一段不带位置信息的压缩分量，即所谓解耦 RoPE。另一个工程代价是上投影：推理时可以把上投影矩阵吸收进相邻线性层以避免显式展开，但这要求推理框架专门支持；不支持的实现里，额外的矩阵乘会抵消掉省下的带宽收益[^attn-variants]。

从压缩手段的分类看，MLA 属于「低秩压缩」这一支：用投影把 K/V 压到低维，是模型结构层面的方案，不能像量化或驱逐那样事后加在已有模型上[^kv-cache-mem]。因此 MLA 的收益只有换模型、或换到支持吸收上投影的推理框架时才能拿到。原文也把 GQA、KV 量化与前缀复用并列为长上下文服务压住 KV 系数的三件套[^kv-cache-mem]。

需要区分两个层次：MHA / MQA / GQA / MLA 改的是**模型结构**（头数与 K/V 的组织方式），而 FlashAttention 一类方案改的是**注意力的实现层**，算出的结果与标准缩放点积注意力一致，不改动模型结构[^flashattention-io-aware]。因此变体选型与注意力后端选型是两件正交的事，可以叠加，也要分别排查。

## 排查入口

### 选型对照

| 变体 | KV 头数 | 质量 | 解码吞吐 | 实现复杂度 |
| --- | --- | --- | --- | --- |
| MHA | n_h | 基准 | 低 | 最简单 |
| MQA | 1 | 通常下降 | 高 | 简单 |
| GQA | n_h/4 ~ n_h/8 | 接近 MHA | 较高 | 简单 |
| MLA | 潜在向量 | 接近或更好 | 高 | 复杂，需框架支持 |

（表内容取自原文「选型权衡」一节[^attn-variants]。）

经验判断：上下文长、并发高、以吞吐为目标时，GQA 是默认的安全选择；有专门 kernel 支持时 MLA 更省显存。模型小、头数少、延迟不敏感时，MHA 最省事。边缘部署可考虑 MQA，但要接受质量损失并做任务评测[^attn-variants]。

### 与 KV 账目的对应

排查「长上下文跑不动」时，先按 `2 × L × n_kv × d_head × bytes × batch × seq_len` 估一遍总量，再判断是变体选型问题、容量问题还是碎片问题；只算权重不算 KV 就做容量规划，是上线后 OOM 的常见原因[^kv-cache-mem]。量化、驱逐、分页与复用这些不改结构的手段，见 [KV 缓存压缩](../concept/kv-cache-compression.md)；缓存本身的账目与量级见 [KV 缓存](../concept/kv-cache.md)。

### 实现层配合：GQA 与 FlashAttention

GQA 省下的是 KV 的读写量，但要真正落到吞吐上，还取决于注意力 kernel 怎么消费这些共享的键值头。FlashAttention 把 Q/K/V 切成能放进片上高速缓存的小块，n×n 的分数矩阵从不落到显存，显存占用从平方级降到线性级[^flashattention-io-aware]。与分组查询注意力配合时，多个查询头共享键值头，**不需要复制键值**——这是原文明确列出的典型用法之一[^flashattention-io-aware]。

工程上 FlashAttention 通常以编译好的扩展形式提供，按加速卡架构选择对应 kernel；它替换的是注意力的实现层，不改动模型结构，因此迁移成本主要在编译与接口适配[^flashattention-io-aware]。这也决定了排查顺序：先确认推理框架正确读到了配置里的 KV 头数（见下文误区 2），再确认注意力后端确实走了融合 kernel；两者任一没对上，GQA 的带宽收益都拿不到[^flashattention-io-aware]。

同时要留意 FlashAttention 自身的边界：多数实现只支持半精度格式，对头维度有上限，滑动窗口、注意力汇点、块稀疏这类特殊掩码往往要单独的 kernel 变体；从源码编译耗时长，且与编译器、驱动版本强耦合，升级环境时容易最先坏掉[^flashattention-io-aware]。收益最大的场景是长序列、训练与预填充阶段、以及较新的 NVIDIA 或 AMD 加速卡；老架构、极短序列或已被其他瓶颈卡住的负载提升有限[^flashattention-io-aware]。

### 常见误区（排查时优先核对）

1. **以为「KV 头越少越好」**：头太少会让不同语义子空间被迫共用同一组 KV，长文检索类任务最先退化，而且这种退化在短问答上往往看不出来[^attn-variants]。
2. **忽略权重形状的对应关系**：GQA 模型不能按 MHA 的方式加载，头数不匹配，权重形状也对不上；换推理框架时必须确认它读得懂配置里的 KV 头数[^attn-variants]。
3. **把「KV cache 省了」等同于「上下文可以无限拉长」**：省显存只是必要条件，位置外推能力、训练长度、有效检索能力是另外几件事[^attn-variants]。
4. **不做端到端测量**：论文里的带宽收益，常被 kernel 实现细节和实际 batch 形状吃掉，务必在自己的服务链路上压测[^attn-variants]。
5. **指望事后把已有模型改成 MLA**：低秩压缩属于结构层面方案，不能事后加；已有模型只能走量化、驱逐、分页这类外部手段[^kv-cache-mem]。
6. **把变体选型与注意力后端混为一谈**：换 GQA 不自动等于变快，还要看后端是否支持共享键值头、是否支持半精度与当前头维；反之，引入 FlashAttention 也不会改变 KV cache 的大小[^flashattention-io-aware]。

### 相关页面

- [自注意力机制](../concept/self-attention.md)：四种变体共同的底层计算形式。
- [KV 缓存](../concept/kv-cache.md)：本页所有成本讨论的对象。
- [KV 缓存压缩](../concept/kv-cache-compression.md)：量化、驱逐与共享等不改结构、可事后施加的压缩手段。
- [FlashAttention](../concept/flash-attention.md)：注意力的 IO 感知实现层，与 GQA 配合时无需复制键值。
- [FlashAttention：IO 感知的精确注意力（资料）](../source/flashattention-io-aware.md)：分块、online softmax 与三版演进的原资料摘要。
- [现代 LLM 配方](../concept/modern-llm-recipe.md)：GQA / MLA 在当代模型配置中的位置。

[^attn-variants]: 02-arch-attention-variants.md（MHA / MQA / GQA / MLA：注意力变体与 KV 成本）
[^kv-cache-mem]: 09-arch-kv-cache.md（KV Cache：显存占用、压缩与复用，「计算公式与量级」「结构变体对缓存的影响」「压缩手段」「常见误区」各节）
[^flashattention-io-aware]: 83-entity-flashattention.md（FlashAttention：IO 感知的精确注意力，「瓶颈在搬数而不是算数」「典型用法与生态位置」「边界、代价与同类取舍」各节）
