---
type: Concept
title: 分页 KV 管理与 PagedAttention
description: 把 KV 切成固定大小的块按需分配、非连续存放，消除按最大长度预分配造成的内碎片，并让前缀共享成为可能；补充块表寻址、写时复制共享、跨请求共享时块表指向同一批物理块并用引用计数管理生命周期、块大小取值区间与抢占换出，以及 vLLM 侧的参数顺序与块大小实测结论；并补充注意力 kernel 侧由推理引擎把不连续缓存块拼成逻辑连续视图的配合方式。
tags:
  - KV Cache
  - 显存管理
  - 分页
  - PagedAttention
  - 前缀复用
  - 推理引擎
  - 块表
  - 写时复制
  - 引用计数
  - 抢占
  - vLLM
  - FlashAttention
  - 注意力 kernel
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:00:30+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:49:05+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:50:24+08:00
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:47:21+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T14:51:47+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T15:00:15+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:13+08:00
  - by: human:reviewer
    at: 2026-12-14T13:57:36+08:00
  - by: human:reviewer
    at: 2026-12-14T15:16:44+08:00
x-wiki-brain-content-hash: sha256:1aafd7e9d39c0a6c8fca864c2e6ff2cf1d41554db8b888750fe097acf9678cd7
sources:
  - id: flashattention-io-aware
    resource: /raw/83-entity-flashattention.md
    title: 83-entity-flashattention.md
  - id: vllm-engine
    resource: /raw/81-entity-vllm.md
    title: 81-entity-vllm.md
  - id: infer-kv-compression
    resource: /raw/35-infer-kv-compression.md
    title: 35-infer-kv-compression.md
  - id: infer-paged-attn
    resource: /raw/32-infer-paged-attention.md
    title: 32-infer-paged-attention.md
  - id: infer-serving-engines
    resource: /raw/31-infer-serving-engines.md
    title: 31-infer-serving-engines.md
  - id: kv-cache-mem
    resource: /raw/09-arch-kv-cache.md
    title: 09-arch-kv-cache.md
---

# 分页 KV 管理与 PagedAttention

## 现象

- 按序列最大长度预分配 KV 显存时，实际用到的部分远小于预留部分，显存利用率极低，形成大量内碎片[^kv-cache-mem]。
- 朴素实现给每个请求按最大序列长度预分配一整块连续显存：输出长度事先未知，留多了浪费、留少了要迁移，不同请求的块长短不一还会在分配器里留下外部碎片；论文实测在部分负载下，真正用来存 KV 的显存不到分配量的一半[^infer-paged-attn]。
- KV cache 是并发上限的决定因素：浪费一半等于并发砍半，所以「省显存就是提吞吐」是后续所有优化的出发点[^infer-paged-attn]。
- KV cache 随 batch × 长度线性增长，而权重是固定成本；长请求、大上下文场景下 KV 占主导，容易出现「长上下文跑不动」[^kv-cache-mem]。
- 量级参考：取 L = 32、n_kv = 8、d_head = 128、FP16 时，单层单 token 约 4 KiB，整模型约 128 KiB/token；三万多 token 的单条请求约 4 GiB，并发 32 条即到百 GiB 量级[^kv-cache-mem]。
- 同一段前缀（系统提示、工具定义、长文档、多轮历史）被多个请求重复做 prefill，算力与显存双重浪费[^kv-cache-mem]。
- 分页 KV 不是某个引擎的私有技巧：它已与连续批处理、前缀缓存一起，成为现代推理引擎的公共底座[^infer-serving-engines]。
- 这套方案的工程出处是 vLLM：2023 年由加州大学伯克利分校的研究团队提出，最初的目的是验证 PagedAttention 这套显存管理方案能否把服务吞吐拉起来，随后演化为社区共建的通用框架[^vllm-engine]。
- vLLM 的取向是「把显存利用率当作一等公民」：多数引擎早期把显存当黑箱、能跑起来就算过关，它反过来先解决 KV cache 怎么放，再谈算子怎么快，整个设计围绕「块」展开——块表、回收、共享、前缀复用[^vllm-engine]。
- 它同时要解决两个问题：一是显存碎片（实测里真正用于存放 KV 的显存常常不到分配量的一半），二是吞吐（静态批处理要求一批请求同进同出，实际被最慢的那条拖住，短请求结束后那部分算力空转，而解码阶段本就受显存带宽限制）[^vllm-engine]。

## 可能原因

- 分配策略是「按最大长度预留连续显存」，而不是按实际生成长度按需分配，于是预留与实用之间的差额全部变成内碎片[^kv-cache-mem]。
- 分页管理把 KV 切成固定大小的块（page），按需分配、非连续存放，从而消除因预留最大长度造成的内碎片；vLLM 的 PagedAttention 是这一思路的代表[^kv-cache-mem]。块大小的具体取值在另一份资料中给出：常见 16 或 32 个 token 一块[^infer-paged-attn]。
- 具体机制是「块表」：每个请求维护一张块表（block table），记录第 i 个逻辑块落在哪个物理块；生成时写满一块再要下一块，最后一块最多浪费不到一个块；attention kernel 按块表 gather KV，不再要求物理连续[^infer-paged-attn]。
- 分页带来三个好处：一是碎片从「按序列」降到「按块」，利用率接近满格；二是共享变便宜——同一 prompt 的多次采样、beam search 的分支、多轮对话的历史，都可以让多个请求指向同一批物理块，写时复制（copy-on-write）；三是换入换出的粒度小，调度器可以在显存紧张时挪走几个块，而不必搬整条序列[^infer-paged-attn]。
- 分页是非连续存放，因此逻辑上连续的 KV 可以落在不连续的物理块上，这使前缀共享成为可能：共享前缀的请求可以指向同一批 KV 块[^kv-cache-mem]。
- 跨请求共享是「零损失」的压缩方式：真正零损失的压缩是「不重复存」，前缀缓存把多个请求共有的前缀 KV 只存一份，分页机制让多个请求的块表指向同一批物理块，并用引用计数管理这批共享块的生命周期；多轮对话、并行采样、beam search、共享长系统提示，都是天然的高共享场景[^infer-kv-compression]。这与前一条的写时复制共享是同一机制的两个侧面：共享时只加引用，某一路请求要改写某个块时才复制[^infer-paged-attn]。
- 三个机制是叠起来的：分页 KV 是底座，连续批处理是调度层的对应物（调度单位是每一步而不是每个请求，某条请求生成完就退出并释放块，等待队列里的新请求在下一步补进来），前缀缓存建在前两者之上——对块内的 token 序列做哈希，命中的块复用已有 KV、跳过这段 prefill[^vllm-engine]。
- 块大小不是越小越好：块小则块表长、索引开销与元数据显存上升，块大则内部碎片变大；常见取值在 16 到 64 之间，要按序列长度分布调[^infer-paged-attn]。
- 显存不够时必须有抢占：选一个牺牲者，把它的 KV 丢掉重算（recompute，之后重跑 prefill）或换到 CPU（swap，受 PCIe 带宽限制）；重算适合短序列，换出适合长序列且主机内存充足的情况[^infer-paged-attn]。新资料给出的判据一致：丢掉某条请求的 KV 后重算，或换到主机内存，前者适合短序列，后者适合长序列[^vllm-engine]。
- 分页管理属于 KV 压缩/复用四类手段之一，另外三类是量化、驱逐与稀疏化、低秩压缩；其中低秩压缩属于模型结构层面的方案，不能事后加[^kv-cache-mem]。
- 容量规划只算权重不算 KV，是上线后 OOM 的常见原因[^kv-cache-mem]。
- 引擎侧的落地路径不同：vLLM 把 PagedAttention 带进主流，模型支持跟得最快、提供 OpenAI 兼容接口，代价是抽象层较多，极端场景要自己改调度或写 kernel；SGLang 用 RadixAttention 把共享相同前缀的请求组织成基数树做缓存复用；TensorRT-LLM 走离线编译路线，做算子融合与 in-flight batching[^infer-serving-engines]。
- 分页不是免费的：块表把 attention 的寻址变成间接访问，kernel 要按块 gather；块太小则元数据开销上升，块太大则尾部浪费增加，块大小需要按负载实测，没有普适最优值[^vllm-engine]。
- 非连续存放的代价被挡在 kernel 之外：与分页缓存配合时，由推理引擎把不连续的缓存块拼成逻辑连续的视图，再交给注意力 kernel[^flashattention-io-aware]。也就是说块表寻址发生在引擎侧，kernel 拿到的仍是逻辑连续的 KV，分页的间接性不必由每个 kernel 变体各自处理。
- 这种配合之所以可行，是因为 FlashAttention 一类实现替换的是注意力的实现层、不改动模型结构，迁移成本主要在编译与接口适配[^flashattention-io-aware]。同一份资料还给出两条与分页共存的工程做法：变长序列用累积长度数组把多条短序列打包成一次调用，避免补齐浪费；与分组查询注意力配合时，多个查询头共享键值头不需要复制键值[^flashattention-io-aware]。
- kernel 侧的适配有边界：多数实现只支持半精度格式，对头维度有上限，特殊掩码（滑动窗口、注意力汇点、块稀疏）往往要单独的 kernel 变体；从源码编译耗时长，且与编译器、驱动版本强耦合，升级环境时容易成为最先坏掉的一环[^flashattention-io-aware]。这些限制与块表带来的间接寻址叠加时，块大小与 kernel 变体要一起选。

## 排查入口

1. 先确认服务是否采用分页式 KV 分配。原文的判断是：分页管理往往是比量化更直接的收益来源，忽略碎片时量化并不能解决利用率问题[^kv-cache-mem]。
2. 按「平均长度 + 峰值长度」两套参数各算一遍 KV 总量，取峰值做上限，核对当前显存预算是否覆盖[^kv-cache-mem]。
3. 上线后监控 KV 占用比例、前缀命中率、被驱逐的块数[^kv-cache-mem]。
4. 命中率长期偏低时，先检查系统提示与检索拼接方式是否稳定——前缀一变，缓存全废；同时注意命中率低时哈希与比对反而成为额外开销，且缓存本身要占显存，可能挤掉 KV 空间[^kv-cache-mem][^infer-paged-attn]。
5. 注意收益边界：前缀缓存省的是 prefill 计算，不省 decode，历史 KV 仍在增长，显存占用仍在涨[^kv-cache-mem]。
6. 分布式部署下缓存通常在单机内存/显存里，跨节点复用需要额外传输，收益取决于网络[^kv-cache-mem]。
7. 评估引擎时把分页 KV 与调度、前缀复用放在一起看：前缀重合度高的负载（多轮对话、共享长系统提示、批量抽取）更吃前缀复用能力，多模型混部与快速迭代更吃模型覆盖与生态[^infer-serving-engines]。
8. 不要拿厂商 benchmark 数字直接做容量规划——那些数字通常在理想 prompt 长度、无并发竞争、关闭采样的条件下取得，搬到线上会严重高估；同时要看首 token 延迟（TTFT）与 P99，而不只看 tokens/s[^infer-serving-engines]。
9. 调块大小：不要一味调小，按序列长度分布在 16 到 64 之间取值，并观察块表元数据显存与最后一块的内部碎片[^infer-paged-attn]。
10. 压测必须用真实的输入输出长度分布：用统一的 512/512 压测，连续批处理的收益会被系统性地低估[^infer-paged-attn]。
11. 延迟归因：分页本身不改变 prefill 的计算量，TTFT 主要受排队与 prefill 长度影响；块表的间接寻址让 attention kernel 多一次索引，通常只有个位数百分比的开销；TPOT 同时受批大小与 KV 读取量影响，批越大每步要读的 KV 越多、单步越慢，所以「吞吐优先」与「延迟优先」在同一个引擎里是两个不同的批上限配置[^infer-paged-attn]。
12. 共享能否命中，前提是 token 序列完全一致：模板差一个空格、工具定义顺序变了、系统提示里插了时间戳，都会让后续块全部失效；这条约束对提示词工程有直接影响——把稳定的内容放前面，把易变的放最后[^infer-kv-compression]。
13. 按风险从低到高推进：先开前缀缓存（无损），再上 8bit KV（几乎无损），然后评估 4bit KV 与滑动窗口，最后才考虑驱逐或低秩；每一步都要用真实流量回归，不能只看公开榜单[^infer-kv-compression]。
14. 评测共享类改动时固定显存预算，同时看质量、压缩比、延迟三件套，并专门检查位置敏感性——多数检索评测把关键信息放在开头或结尾，容易高估效果，建议把关键信息随机放到不同深度各测一遍[^infer-kv-compression]。
15. 参数按顺序定：先定长度上限，再定并发与预算，最后调块大小。显存占用比例是预算参数，引擎按它推算能放多少 KV 块，给满会把临时张量的余量吃掉；同时在跑的请求数上限与平均序列长度共同决定 KV 峰值，是最容易调过头的旋钮；单步 token 预算约束 prefill 与 decode 的混排比例；最大序列长度设得过大，峰值随之抬升[^vllm-engine]。
16. 块大小按负载实测，不要指望普适最优值：块太小元数据开销上升，块太大尾部浪费增加[^vllm-engine]。
17. 尾延迟抖动要单独看：每步重组批次、prefill 与 decode 混跑，会让每 token 输出时间抖动；抢占带来的重算会放大尾延迟[^vllm-engine]。
18. 选型可简化成三问：模型结构是否足够新、硬件是否只有一家供应商可选、前缀重合度是否高；三者都模糊时，vLLM 的覆盖面和生态让它成为默认起点[^vllm-engine]。
19. 分页与注意力 kernel 的配合要单独验证：确认引擎是否先把不连续的缓存块拼成逻辑连续的视图再调用 kernel；若更换了 kernel 变体（半精度格式、头维度上限、特殊掩码），要回归长序列与变长打包两条路径[^flashattention-io-aware]。
20. 收益边界要分清：FlashAttention 一类实现在长序列、训练与预填充阶段、较新的加速卡上收益最大；老架构、极短序列、或已被其他瓶颈卡住的负载提升有限[^flashattention-io-aware]。

KV 的字节数公式、结构变体（MHA / MQA / GQA / MLA）对缓存系数的影响，见 [KV Cache](../concept/kv-cache.md)；分块哈希、命中条件与多租户隔离，见 [前缀缓存与语义缓存](../concept/prefix-caching.md)[^kv-cache-mem]。分页解决的是「KV 怎么放」，KV 本身还能再压——量化、驱逐与低秩分解见 [KV Cache 压缩：量化、驱逐与共享](../concept/kv-cache-compression.md)[^infer-paged-attn]；其中「跨请求共享」一路正是靠分页的块表与引用计数落地[^infer-kv-compression]。分页 KV 所服务的调度机制（以「每一步」而非「每个请求」为调度单位）见 [连续批处理](../concept/continuous-batching.md)；两个机制合起来把早期推理服务的吞吐抬了一个量级，原文见 [PagedAttention 与连续批处理](../source/paged-attention-continuous-batching.md)[^infer-paged-attn]。把分页 KV、连续批处理与前缀缓存三件套打包落地的引擎本体见 [vLLM](../entity/vllm.md)[^vllm-engine]。vLLM、SGLang、TensorRT-LLM 三条路线的取舍与选型清单见 [推理引擎：vLLM、SGLang、TensorRT-LLM 的取舍](../source/inference-serving-engines.md)[^infer-serving-engines]。分页把 KV 变成非连续之后，注意力 kernel 侧如何配合（引擎拼出逻辑连续视图再交给 kernel）见 [FlashAttention：IO 感知的精确注意力](../concept/flash-attention.md)[^flashattention-io-aware]，原文见 [FlashAttention：IO 感知的精确注意力（资料）](../source/flashattention-io-aware.md)。

[^kv-cache-mem]: 09-arch-kv-cache.md，《KV Cache：显存占用、压缩与复用》「计算公式与量级」「压缩手段」「复用：前缀缓存」「常见误区」「实践建议」各节。
[^infer-serving-engines]: 31-infer-serving-engines.md，《推理引擎：vLLM、SGLang、TensorRT-LLM 的取舍》「三个引擎的定位」「连续批处理、分页 KV 与前缀缓存」「选型清单」「常见误区」各节。
[^infer-paged-attn]: 32-infer-paged-attention.md，《PagedAttention 与连续批处理》「朴素实现的浪费」「分页：块表与按需分配」「抢占、优先级与公平」「对 TTFT 与 TPOT 的影响」「常见误区」各节。
[^infer-kv-compression]: 35-infer-kv-compression.md，《KV Cache 压缩：量化、驱逐与共享》「跨请求共享」「评测方法」「实践建议」各节。
[^vllm-engine]: 81-entity-vllm.md，《vLLM：开源推理引擎与 PagedAttention 的出处》「它是什么」「它解决的两个问题」「核心机制」「典型用法与配置要点」「边界与代价」「与同类引擎的取舍」各节。
[^flashattention-io-aware]: 83-entity-flashattention.md，《FlashAttention：IO 感知的精确注意力》「典型用法与生态位置」「边界、代价与同类取舍」各节。
