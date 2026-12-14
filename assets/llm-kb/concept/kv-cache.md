---
type: Concept
title: KV 缓存与解码阶段的访存瓶颈
description: 解码生成每个 token 都要读入全部历史 K/V；本页补充每 token 缓存公式、随 batch×长度线性增长、结构变体、压缩/复用手段，以及投机解码被拒绝 token 的 KV 回滚。
tags:
  - 注意力
  - KV缓存
  - 推理性能
  - 显存带宽
  - 解码
  - 位置编码
  - RoPE
  - KV压缩
  - 前缀缓存
  - 分页管理
  - 容量规划
  - 长上下文
  - FlashAttention
  - IO瓶颈
  - 投机解码
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:46:03+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:51:51+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:00:30+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:02:00+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:57:06+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:07+08:00
  - by: human:reviewer
    at: 2026-12-14T13:56:40+08:00
x-wiki-brain-content-hash: sha256:eddc12471a1e7afb1532b5baabbb59721ec425ce4f8476c0b549272a44bfe7c0
sources:
  - id: spec-decoding
    resource: /raw/33-infer-speculative-decoding.md
    title: 33-infer-speculative-decoding.md
  - id: arch-long-context
    resource: /raw/08-arch-long-context.md
    title: 08-arch-long-context.md
  - id: kv-cache-mem
    resource: /raw/09-arch-kv-cache.md
    title: 09-arch-kv-cache.md
  - id: arch-position-encoding
    resource: /raw/05-arch-position-encoding.md
    title: 05-arch-position-encoding.md
  - id: attn-variants
    resource: /raw/02-arch-attention-variants.md
    title: 02-arch-attention-variants.md
---

# KV 缓存与解码阶段的访存瓶颈

# 现象

解码阶段生成第 t 个 token 时，必须读入全部历史 K/V，因此键值缓存（KV cache）同时占用显存与显存带宽[^attn-variants]。在标准多头注意力（MHA）下，每层每 token 的缓存量约为 `2 × n_h × d_head × 字节数`[^attn-variants]。

以 32 层、32 头、每头 128 维、FP16 为例：单层单 token 约 16 KiB，整模型每 token 约 512 KiB；三万多 token 的上下文，单条请求的 KV cache 就到十几 GiB 量级[^attn-variants]。

表现为：显存被缓存挤占、可支持的并发请求数下降；解码吞吐上不去，但 GPU 算力利用率并不高[^attn-variants]。

若不缓存，第 t 步要重算前面 t−1 个 token 的 key/value，总计算量按平方增长；KV cache 就是把这些 K/V 留下来复用，把每步成本降到线性。它是推理系统里最重要的数据结构，也是最主要的显存消耗者——很多「长上下文跑不动」的问题，本质是 KV cache 装不下[^kv-cache-mem]。

通用写法：每层每 token 的 KV cache 字节数为 `2 × n_kv_heads × d_head × bytes_per_element`（系数 2 是 K 和 V 各一份）；整模型、整批、整序列的总量为 `2 × L × n_kv × d_head × bytes × batch × seq_len`[^kv-cache-mem]。

取 L = 32、n_kv = 8、d_head = 128、FP16：单层单 token 约 4 KiB，整模型约 128 KiB/token；三万多 token 的单条请求就是约 4 GiB，若并发 32 条，量级直接到百 GiB[^kv-cache-mem]。这与上文 32 头 MHA 例子的差别来自 KV 头数（32 对 8），不是口径冲突。

关键结论：KV cache 随 batch × 长度线性增长，而权重是固定成本。短请求、大并发时权重占主导；长请求、大上下文时 KV 占主导，二者的优化手段完全不同[^kv-cache-mem]。

位置编码与 KV cache 是正交的两件事：位置编码只影响 q·k 这一步，不影响 value 的聚合方式；缓存里存的是已经乘过旋转的 k，位置信息已经烧进数值里[^arch-position-encoding]。

同一现象在注意力计算本身还有一层来源：标准注意力要显式构造 n×n 的分数矩阵 S，计算量与 S 的显存都随 n² 增长，序列从 8K 拉到 128K，n² 项涨 256 倍[^arch-long-context]。但真正的瓶颈往往不是浮点运算而是显存带宽——GPU 的算力增长快于带宽增长，注意力的每一步都要把大矩阵在 HBM 与片上 SRAM 之间搬来搬去，搬运时间远超计算时间，所以优化目标不是少做乘加，而是少读写[^arch-long-context]。解码时读入全部历史 K/V 正属于这类访存，与 FlashAttention 面对的 IO 瓶颈同源，见 [FlashAttention 与 IO 瓶颈](../concept/flash-attention.md)。

同一块「闲置算力」还有另一种用法：自回归解码每一步只产出一个 token，却要把整个模型的权重从显存读一遍，batch 较小时 GPU 算力大量闲置，瓶颈是显存带宽而不是浮点算力；投机解码正是拿这块闲置算力去换带宽——先让便宜的草稿猜几个 token，再让目标模型一次前向并行验证，一次前向最多吐出好几个 token[^spec-decoding]。代价是验证阶段会引入一批「被拒绝」的位置，其 KV 必须回滚，见下文与 [投机解码](../concept/speculative-decoding.md)。

长上下文推理的显存由几块组成，量级差别很大：KV cache 随「层数 × KV 头数 × 头维 × 序列长度 × 并发」线性增长，在解码阶段通常是最大项，且会随对话轮次持续累积；激活与中间张量在 prefill 阶段一次性处理整段输入，峰值很高，分块（chunked prefill）可以把它压平，代价是首 token 延迟上升；此外还有注意力工作区，以及固定的权重与框架开销[^arch-long-context]。所以「窗口 128K」在实际服务里常被 KV cache 卡住：一个 70B 级（80 层左右）模型的单条 128K 请求就可能要几十 GiB，并发一上来就 OOM；工程上要么降并发，要么用量化 KV，要么靠前缀缓存复用[^arch-long-context]。展开见 [长上下文服务的显存构成](../concept/long-context-serving-memory.md)。

# 可能原因

- **缓存量随规模线性增长**：层数、KV 头数、头维任一增大，每 token 的缓存量按同一比例增长，长上下文下单请求即可吃掉大量显存[^attn-variants]。
- **解码阶段算术强度低**：每读一个权重或缓存元素只做很少的乘加，GPU 算力大量闲置，时间主要花在把 KV 从显存搬到片上；因此减少 KV 的读写量，往往比减少浮点运算数更能提升吞吐[^attn-variants]。
- **KV 头数没有压缩**：MHA 保留 n_h 个独立 KV 头；MQA 把 K/V 头数压到 1、所有 query 头共用一组，KV cache 直接降到约 1/n_h，解码带宽瓶颈大幅缓解，解码吞吐可提升数倍[^attn-variants]。
- **分组粒度选择不当**：GQA 把 n_h 个 query 头分成 G 组、每组共享一组 KV（n_kv = G），G = n_h 时退化为 MHA，G = 1 时退化为 MQA，常见取值是 n_h 的四分之一到八分之一[^attn-variants]。
- **未做 KV 低秩压缩**：MLA 不减少头数，而是把每层 K/V 联合投影到低维潜在向量 c，缓存只存该潜向量与一小段携带位置信息的 key 分量，推理时再上投影还原[^attn-variants]。
- **结构变体直接决定 n_kv**：MHA 的 n_kv = n_h，缓存最大；MQA 的 n_kv = 1，缓存降到 1/n_h 但质量有损失；GQA 的 n_kv 取 n_h 的 1/4 到 1/8，是当前主流折中；MLA 缓存的是低维潜在向量加一小段旋转位置编码（RoPE）分量，压缩比更高，但需要推理框架支持吸收上投影[^kv-cache-mem]。
- **层数与头维也进公式**：层数 L 和头维 d_head 直接进缓存公式，这就是为什么同样参数量下，「层少头宽」与「层多头窄」的 KV 开销可能差不少[^kv-cache-mem]。
- **未做 KV 量化**：把 KV 从 FP16 降到 INT8/FP8，理论上省一半；更激进的做法对 K 与 V 采用不同精度（K 对量化更敏感）。代价是精度损失与反量化开销，需要按任务验证[^kv-cache-mem]。
- **未做驱逐与稀疏化**：只保留「重要」token 的 KV，例如按累计注意力权重筛（heavy hitter 类方法），或保留最近窗口加少量「注意力汇」位置。省显存明显，但长文精确检索会退化，且实现复杂[^kv-cache-mem]。
- **未做分页管理**：按最大长度预分配会让显存利用率极低；把 KV 切成固定大小的块（page）、按需分配、非连续存放，可消除因预留最大长度造成的内碎片[^kv-cache-mem]。
- **前缀未复用**：很多请求共享同一段前缀（固定的系统提示、工具定义、长文档、多轮对话历史），若没有按内容哈希缓存前缀 KV 块，每个请求都要重复做这段 prefill[^kv-cache-mem]。
- **未做分块 prefill**：prefill 阶段一次性处理整段输入，中间激活的峰值很高；分块（chunked prefill）可以把峰值压平，代价是首 token 延迟上升[^arch-long-context]。
- **位置信息烧进缓存，前缀复用受位置约束**：因为缓存里存的是已乘过旋转的 k，同一个 token 在不同位置必须重新计算 k；前缀位置固定时缓存可复用，一旦插入或移动位置，缓存就失效[^arch-position-encoding]。
- **频率基底与训练长度不匹配**：RoPE 的频率基底（base，常见取 10000）决定「多远算远」，训练长度固定时，超出训练长度的位置会落到模型没见过的相位区间，注意力分数失真，长文表现断崖式下降[^arch-position-encoding]。
- **投机解码验证后未回滚 KV**：一轮里草稿先自回归生成 γ 个候选 token，目标模型对这 γ 个位置做一次前向，再从左到右逐个判定接受、遇到第一个拒绝就停；被拒绝的 token 对应的 KV 必须丢弃或回滚，块表要能截断到接受长度，否则后续 attention 会读到脏数据[^spec-decoding]。
- **投机解码与量化叠加时精度策略不一致**：草稿和目标要用一致的精度策略，否则接受率会异常下降，这是混合精度部署里很隐蔽的一类问题[^spec-decoding]。
- **batch 增大后投机解码收益递减**：batch 很小时 decode 是纯带宽受限，验证 γ 个位置的边际成本低，收益最大；batch 增大后算力饱和，验证本身要花时间，收益递减，甚至可能为负[^spec-decoding]。

压缩与复用的四条手段（量化、驱逐与稀疏化、低秩压缩、分页管理）各自的精度损失与实现代价，见 [KV Cache 压缩：量化、驱逐与共享](../concept/kv-cache-compression.md)；分页分配与写时复制的机制见 [PagedAttention 与连续批处理](../concept/paged-attention.md)；前缀共享的分块哈希、命中条件与多租户隔离见 [前缀缓存与语义缓存](../concept/prefix-caching.md)。

# 排查入口

1. 先确认模型用的是哪种注意力变体、配置里的 KV 头数是多少，再估算每 token 缓存量与实际上下文长度下的总占用[^attn-variants]。
2. 若考虑换用 GQA，注意它可以从已训练好的 MHA 检查点继续训练得到：把同组 KV 头做平均池化作为初始化，再用少量 token 继续训练，成本远低于从头训练[^attn-variants]。
3. 若考虑 MLA，需确认推理框架是否支持把上投影矩阵吸收进相邻线性层；不支持的实现里，额外的矩阵乘会抵消掉省下的带宽收益[^attn-variants]。另外 MLA 需要解耦 RoPE：把 K 拆成一小段携带 RoPE 的分量与一段不带位置信息的压缩分量[^attn-variants]。
4. 不要以为「KV 头越少越好」：头太少会让不同语义子空间被迫共用同一组 KV，长文检索类任务最先退化，且这种退化在短问答上往往看不出来[^attn-variants]。
5. 换推理框架时核对权重形状：GQA 模型不能按 MHA 的方式加载，头数不匹配、权重形状也对不上，必须确认框架读得懂配置里的 KV 头数[^attn-variants]。
6. 不要把「KV cache 省了」等同于「上下文可以无限拉长」：省显存只是必要条件，位置外推能力、训练长度、有效检索能力是另外几件事[^attn-variants]。
7. 务必做端到端压测：论文里的带宽收益常被 kernel 实现细节和实际 batch 形状吃掉[^attn-variants]。
8. 做前缀缓存（prefix cache）复用时先确认位置是否固定：前缀位置不变时缓存可复用，一旦插入或移动位置，缓存即失效，需要重算 k[^arch-position-encoding]。
9. 换框架时核对 RoPE 缩放参数是否被读到：不同实现的 RoPE 缩放参数写在配置里，若没读到，位置就会算错，表现为「模型突然变笨」[^arch-position-encoding]。
10. 区分「外推不崩」与「有效长上下文」：位置插值（PI）、NTK-aware 缩放、YaRN 都属于训练后再扩展，能让模型在更长输入上不至于崩掉，但不等于获得等量的有效能力；评估必须用检索类任务（needle-in-a-haystack 及其变体），不能只看困惑度[^arch-position-encoding]。
11. 按公式算两套账：用「平均长度 + 峰值长度」两套参数各算一遍 KV 总量，取峰值做上限；只算权重不算 KV 就做容量规划，是上线后 OOM 的常见原因[^kv-cache-mem]。具体算法见 [KV 缓存容量规划](../procedure/kv-cache-capacity-planning.md)。
12. 上线后监控 KV 占用比例、前缀命中率、被驱逐的块数；若命中率长期偏低，先检查系统提示与检索拼接方式是否稳定（前缀一变，缓存全废），再考虑加容量[^kv-cache-mem]。
13. 别把前缀缓存当「长对话免费」：历史 KV 仍在增长，显存占用仍在涨，只是不重复计算[^kv-cache-mem]。
14. 别把 KV 量化当无损：低比特 KV 在长文检索、精确数字复述上最先出问题，必须用真实任务验证[^kv-cache-mem]。
15. 别忽略碎片：按最大长度预分配会让显存利用率极低，分页管理往往是比量化更直接的收益来源[^kv-cache-mem]。
16. 认清前缀缓存的收益边界：收益来自「省 prefill 计算」，不省 decode；前缀越长、命中率越高收益越大，短前缀或低命中率时哈希与查表的开销可能抵消收益；缓存本身要占显存，需要设定容量与淘汰策略（常见是 LRU）；分布式部署下缓存通常在单机内存/显存里，跨节点复用需要额外传输，收益取决于网络[^kv-cache-mem]。
17. 先测有效长度，再谈窗口：用 needle 类测试加上自己的真实长文任务（合同条款定位、日志时间线、跨章节对比）各测一遍；「迷失在中间」现象说明关键信息放在长文开头或结尾时模型能找到，放在中段召回率明显下降，窗口足够、位置编码也扩展过，注意力仍会偏向首尾和显眼片段[^arch-long-context]。
18. 区分三个数：训练长度是数据里真实出现的最长序列，窗口配置是推理框架允许的最大 token 数，有效长度是模型在检索、多跳、长文摘要等任务上实际表现不退化的范围；第三个往往最小，也最该被测量[^arch-long-context]。
19. 长文场景优先做「检索 + 精读」两级，而不是无脑塞满窗口：把整本手册塞进窗口，既贵又未必准，先检索再精读往往更稳[^arch-long-context]。
20. 服务侧用分块 prefill 控制峰值显存、用前缀缓存复用固定系统提示，并关注尾延迟而非均值——长请求的 prefill 是尖峰，容易拖垮同批其他请求[^arch-long-context]。
21. 启用投机解码时先查 KV 回滚：确认被拒绝 token 的 KV 被丢弃或回滚、块表能截断到接受长度，否则后续 attention 会读到脏数据[^spec-decoding]。
22. 投机解码与量化叠加时，核对草稿与目标是否用一致的精度策略，接受率异常下降往往出在这里[^spec-decoding]。
23. 评估投机解码不要只看平均加速比：要看不同任务（代码、数学、闲聊、结构化输出）的接受率分布、看 P99 延迟、看开启后显存是否够、批上限是否被迫下调；常见现象是平均延迟明显下降但 P99 反而变差，因为长尾请求接受率低，多付了草稿成本却没省下验证时间[^spec-decoding]。
24. 判断投机解码在当前部署里有没有空间：它用算力换算力，在算力已经饱和的部署里没有空间；接受率还会随 prompt 分布漂移，需要在线监控并支持按流量切换开关[^spec-decoding]。部署前的逐项核对见 [投机解码部署检查清单](../procedure/speculative-decoding-deployment-checklist.md)。

相关页面：[自注意力](../concept/self-attention.md)、[位置编码](../concept/position-encoding.md)、[长上下文扩展](../concept/long-context-extension.md)、[注意力变体](../concept/attention-variants.md)、[KV Cache 压缩：量化、驱逐与共享](../concept/kv-cache-compression.md)、[前缀缓存与语义缓存](../concept/prefix-caching.md)、[PagedAttention 与连续批处理](../concept/paged-attention.md)、[KV 缓存容量规划](../procedure/kv-cache-capacity-planning.md)、[长上下文服务的显存构成](../concept/long-context-serving-memory.md)、[FlashAttention 与 IO 瓶颈](../concept/flash-attention.md)、[长上下文：FlashAttention、分块与位置外推](../source/flash-attention-long-context.md)、[投机解码](../concept/speculative-decoding.md)、[投机解码部署检查清单](../procedure/speculative-decoding-deployment-checklist.md)。

[^arch-long-context]: 08-arch-long-context.md，《长上下文：FlashAttention、分块与位置外推》
[^kv-cache-mem]: 09-arch-kv-cache.md，《KV Cache：显存占用、压缩与复用》
[^attn-variants]: 02-arch-attention-variants.md，《MHA / MQA / GQA / MLA：注意力变体与 KV 成本》
[^arch-position-encoding]: 05-arch-position-encoding.md，《位置编码：从正弦编码到 RoPE / YaRN》
[^spec-decoding]: 33-infer-speculative-decoding.md，《投机解码：草稿模型、Medusa 与 EAGLE》
