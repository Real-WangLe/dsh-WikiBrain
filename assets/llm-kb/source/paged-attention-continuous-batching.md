---
type: Source
title: PagedAttention 与连续批处理（资料摘要）
description: 一份讲 LLM 推理服务两大机制的资料：用分页块表按需分配 KV cache 消除碎片与共享前缀，用迭代级调度让每步重新组批，并覆盖抢占、公平性、TTFT/TPOT 影响与三个常见误区。
tags:
  - 推理服务
  - KV cache
  - PagedAttention
  - 连续批处理
  - 调度
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:50:24+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:43+08:00
x-wiki-brain-content-hash: sha256:5b44963506cb2f22b59a6eeb3cf47d4ad5e54cc1c1e820c6f237121e409c6a70
sources:
  - id: infer-paged-attn
    resource: /raw/32-infer-paged-attention.md
    title: 32-infer-paged-attention.md
---

# PagedAttention 与连续批处理（资料摘要）

## 资料信息

- 原始文件：`/raw/32-infer-paged-attention.md`，本页所有结论均出自该文件[^infer-paged-attn]。
- 作者、版本号、生效日期：原文未给出。
- 主题定位：LLM 推理服务中「KV cache 怎么放」与「每一步让谁上 GPU」两个机制，以及它们对吞吐、延迟与公平性的影响[^infer-paged-attn]。
- 原文的核心判断：这两个机制解决的是同一件事的两面——服务里 GPU 大部分时间在等显存而不是在算；省显存就是提吞吐[^infer-paged-attn]。

## 覆盖范围

### 讲了什么

1. **朴素实现的浪费**：早期 serving 按最大序列长度给每个请求预分配一整块连续显存，而输出长度事先未知，留多了浪费、留少了要迁移，不同请求块长不一还会留下外部碎片；论文实测部分负载下真正存 KV 的显存不到分配量的一半，而 KV cache 正是并发上限的决定因素[^infer-paged-attn]。
2. **分页机制**：把 KV cache 切成固定大小的块（常见 16 或 32 个 token 一块），每个请求维护一张块表记录第 i 个逻辑块落在哪个物理块，写满一块再要下一块，attention kernel 按块表 gather KV、不再要求物理连续；由此得到碎片从「按序列」降到「按块」、共享变便宜（同一 prompt 多次采样、beam search 分支、多轮对话历史可指向同一批物理块，写时复制）、换入换出粒度小三个好处。详见 [PagedAttention（分页注意力）](../concept/paged-attention.md)[^infer-paged-attn]。
3. **连续批处理**：静态批处理要求一批请求同时开始同时结束，实际是等最慢的那个；连续批处理（迭代级调度）把调度单位改成每一步，每步 decode 后检查谁出了结束符、释放其块、再从等待队列补进新请求，准入受空闲 KV 块数约束。收益与请求长度分布的方差正相关，长短混杂的真实流量下吞吐提升常常是数倍。详见 [连续批处理](../concept/continuous-batching.md)[^infer-paged-attn]。
4. **抢占、优先级与公平**：显存不够时必须选一个牺牲者，把它的 KV 丢掉重算（recompute，之后重跑 prefill）或换到 CPU（swap，受 PCIe 带宽限制）；重算适合短序列，换出适合长序列且主机内存充足的情况。纯先来先服务简单，但一个超长请求会拖住后面所有短请求，按 token 计费的公平调度、SLO 感知调度、给交互请求更高优先级的分层队列都是常见做法[^infer-paged-attn]。
5. **对 TTFT 与 TPOT 的影响**：分页本身不改变 prefill 计算量，TTFT 主要受排队与 prefill 长度影响，块表的间接寻址让 attention kernel 多一次索引，通常只有个位数百分比的开销；TPOT 同时受批大小与 KV 读取量影响，批越大每步要读的 KV 越多、单步越慢，所以「吞吐优先」与「延迟优先」在同一引擎里是两个不同的批上限配置。原文强调排队时间要计入 TTFT，很多团队只优化 prefill 计算却忽略了请求在队列里等的那几百毫秒[^infer-paged-attn]。
6. **三个常见误区**：块大小并非越小越好（块小则块表长、索引开销与元数据显存上升，块大则内部碎片变大，常见取值在 16 到 64 之间，要按序列长度分布调）；开了前缀缓存不一定快（命中率低时哈希与比对反而成为额外开销，且缓存本身占显存、可能挤掉 KV 空间，见 [前缀缓存与语义缓存](../concept/prefix-caching.md)）；评估调度效果不能忽视长度方差，用统一的 512/512 压测会系统性低估连续批处理的收益[^infer-paged-attn]。
7. **延伸方向**：分页解决的是「怎么放」，KV 本身还能再压——量化、驱逐与低秩分解见 [KV Cache 压缩：量化、驱逐与共享](../concept/kv-cache-compression.md)；chunked prefill 与 prefill/decode 分离是为缓解新请求 prefill 与已有请求 decode 混跑造成的 TPOT 抖动而出现的，吞吐与延迟的整体取舍见 [推理引擎的吞吐与延迟权衡](../concept/inference-serving-engine-tradeoffs.md)[^infer-paged-attn]。

### 没讲什么

- 未给出任何具体引擎的版本号、默认块大小配置或参数取值，只给出「常见 16 或 32 个 token 一块」与「常见取值在 16 到 64 之间」这类区间描述[^infer-paged-attn]。
- 未给出抢占时 recompute 与 swap 的量化判据（如序列长度阈值、PCIe 带宽数值），只给出定性取舍[^infer-paged-attn]。
- 未给出前缀缓存的命中条件、淘汰策略与多租户边界，原文明确指向另一篇资料[^infer-paged-attn]。
- 未给出量化、驱逐、低秩分解的具体算法与精度损失数据，同样指向另一篇资料[^infer-paged-attn]。
- 原文列出的延伸阅读为四篇论文（PagedAttention、Orca、Sarathi-Serve、SGLang），本页不复述其内容[^infer-paged-attn]。

[^infer-paged-attn]: 32-infer-paged-attention.md（/raw/32-infer-paged-attention.md）
