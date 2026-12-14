---
type: Concept
title: 前缀缓存（Prefix Caching）
description: 按内容哈希复用共享前缀的 KV 块以跳过对应 prefill；补充块级哈希、多轮对话复用、租户隔离、淘汰策略与四项评测指标，以及「零损失压缩」视角下的引用计数共享、稳定内容放前/易变内容放后的提示组织约束与按风险排序的压缩推进顺序。
tags:
  - KV Cache
  - 前缀缓存
  - 推理优化
  - 显存管理
  - prefill
  - 推理引擎
  - SGLang
  - PagedAttention
  - 连续批处理
  - 语义缓存
  - 多租户
  - 缓存评测
  - 跨请求共享
  - 引用计数
  - 提示词工程
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:00:30+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:49:05+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:50:24+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:07:38+08:00
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:47:21+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T14:51:47+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:14+08:00
  - by: human:reviewer
    at: 2026-12-14T13:57:40+08:00
  - by: human:reviewer
    at: 2026-12-14T15:16:48+08:00
x-wiki-brain-content-hash: sha256:55f27aea5dcc9a7b6617c77f0c402d80186806ca642f5a19e444bb107346e7e5
sources:
  - id: vllm-engine
    resource: /raw/81-entity-vllm.md
    title: 81-entity-vllm.md
  - id: infer-kv-compression
    resource: /raw/35-infer-kv-compression.md
    title: 35-infer-kv-compression.md
  - id: infer-prefix-cache
    resource: /raw/38-infer-prefix-cache.md
    title: 38-infer-prefix-cache.md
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

# 前缀缓存（Prefix Caching）

## 现象

请求共享同一段前缀（系统提示、工具定义、长文档、多轮历史）时，前缀缓存把这段前缀算出的 KV 块按内容哈希存起来，后续请求命中即跳过对应 prefill[^kv-cache-mem]。

- 收益只来自省 prefill，不省 decode；前缀越长、命中率越高收益越大，短前缀或低命中率时哈希与查表开销可能抵消收益[^kv-cache-mem]。
- 做法：token 序列按固定大小分块（常见 16 或 32 token），每块连同其前缀算哈希，建立「块哈希 → KV 物理块」映射；新请求从头逐块查表，命中即复用，从第一个未命中块开始 prefill[^infer-prefix-cache]。
- 命中条件严格：必须从第一个 token 起完全一致；系统提示改一字、工具定义换序、模板插入时间戳或随机 ID，都会让该位置之后的块全部失效，这是命中率上不去的最常见原因[^infer-prefix-cache]。
- 收益两块：省被命中部分的 prefill 计算，首 token 延迟下降；省这部分 KV 的重复占用，并发上限提升[^infer-prefix-cache]。
- 多轮对话天然适合：每轮只为新内容算 KV；但上下文被截断、重排或系统提示改动时缓存失效。命中缓存不等于「长对话免费」，历史 KV 仍在增长[^kv-cache-mem]。
- 引擎层面，前缀缓存与连续批处理、分页 KV 并列为现代引擎的公共底座[^infer-serving-engines]；vLLM 的设计正围绕「块」展开——块表、回收、共享、前缀复用[^vllm-engine]。
- 分页把 KV 切成固定大小块，每请求一张块表记录逻辑块落在哪个物理块；同一 prompt 的多次采样、beam search 分支、多轮历史可让多个请求指向同一批物理块，写时复制[^infer-paged-attn]。
- 压缩视角下它是唯一「零损失」手段：不改变任何 KV 数值，只让共有前缀只存一份，用引用计数管理生命周期[^infer-kv-compression]。

## 可能原因

前提是 KV 能被切成可独立寻址、可共享的块：分页按需分配、非连续存放，消除预留最大长度造成的内碎片[^kv-cache-mem]。机制见 [PagedAttention](../concept/paged-attention.md) 与 [连续批处理](../concept/continuous-batching.md)。

- 缓存本身占显存，需设容量与淘汰策略（常见 LRU），命中率与容量是一对矛盾[^kv-cache-mem]；也可按「重算成本 × 命中频率」加权淘汰，开启后必须重测容量[^infer-prefix-cache]。
- 分布式部署下缓存通常在单机显存，跨节点复用需额外传输，收益取决于网络[^kv-cache-mem]。
- 显存账目：每层每 token KV 字节数为 `2 × n_kv_heads × d_head × bytes_per_element`；取 L = 32、n_kv = 8、d_head = 128、FP16 时单层单 token 约 4 KiB，整模型约 128 KiB/token[^kv-cache-mem]。
- 结构变体改变可复用块大小：MHA 缓存最大，MQA 降到 1/n_h，GQA 取 n_h 的 1/4 到 1/8 是主流折中，MLA 压缩比更高但需框架支持吸收上投影[^kv-cache-mem]。
- 引擎实现上 SGLang 用 RadixAttention 把共享前缀的请求组织成基数树，多轮对话、共享长系统提示、批量抽取这类负载更划算[^infer-serving-engines]；vLLM 则以显存利用率为一等公民，先解决 KV 怎么放再谈算子怎么快[^vllm-engine]。
- 块大小影响可复用粒度与开销：块小则块表长、索引与元数据显存上升，块大则内碎片变大；常见 16 到 64，按序列长度分布调[^infer-paged-attn]。
- 多轮对话破坏前缀的常见操作：按 token 预算从中间裁剪历史、每轮重新摘要、把检索结果插在系统提示之后、在系统提示里写当前时间[^infer-prefix-cache]。
- 工程建议：稳定内容放最前（系统提示、工具定义、固定示例），易变内容放最后（用户输入、检索结果、时间戳）；历史只追加不修改；需裁剪时从尾部截断，或「摘要 + 最近若干轮」并把摘要放固定位置[^infer-prefix-cache]。
- 与语义缓存边界：前缀缓存确定性、无损、工程上安全；语义缓存概率性、有损、需谨慎设边界，混为一谈是很多事故的起点[^infer-prefix-cache]。
- 多租户下缓存键必须含租户标识与权限上下文：共享 KV 等价于共享上下文内容，跨租户共享即数据泄露，通常按安全域划分缓存池或在键里加租户前缀；计费口径也要提前定[^infer-prefix-cache]。
- 压缩手段推进顺序按风险从低到高：先开前缀缓存（无损），再上 8bit KV（几乎无损），然后评估 4bit KV 与滑动窗口，最后才考虑驱逐或低秩[^infer-kv-compression]。token 合并、摘要式压缩破坏「可逐 token 对齐、可回滚」，与依赖精确前缀匹配的前缀缓存天然不兼容[^infer-kv-compression]。

## 排查入口

上线后监控 KV 占用比例、前缀命中率、被驱逐的块数[^kv-cache-mem]。

1. 命中率长期偏低，先查系统提示与检索拼接是否稳定，再考虑加容量[^kv-cache-mem]。
2. 容量规划按「平均长度 + 峰值长度」各算一遍，取峰值做上限；只算权重不算 KV 是上线后 OOM 的常见原因[^kv-cache-mem]。
3. 怀疑引擎选型时先看命中率：量化方案、批上限、前缀缓存命中率对成本的影响往往比换引擎更大；换引擎前用自己流量做 A/B 压测并统一指标口径[^infer-serving-engines]。
4. 开了缓存不等于一定快：命中率低时哈希与比对成为额外开销，缓存还占显存[^infer-paged-attn]。
5. 评测看四项：命中率、节省的 prefill token 数、首 token 延迟的分位改善、开启后并发上限的变化；不要只看命中率，要按节省的算力加权[^infer-prefix-cache]。
6. 排查「显存不释放」时先确认是否仍有请求持有旧块（引用计数），再怀疑淘汰策略失灵[^infer-kv-compression]。
7. 评估任何压缩手段都要固定显存预算，比较质量、压缩比、延迟三件套[^infer-kv-compression]。

分块哈希的具体哈希函数选型，原文未给出[^infer-prefix-cache]。vLLM 的定位与取舍见 [vLLM](../entity/vllm.md)[^vllm-engine]。

[^vllm-engine]: 81-entity-vllm.md，《vLLM：开源推理引擎与 PagedAttention 的出处》——「它是什么」「它解决的两个问题」「与同类引擎的取舍」各节。
[^infer-prefix-cache]: 38-infer-prefix-cache.md，《前缀缓存与语义缓存》——「前缀缓存怎么命中」「多轮对话的复用」「语义缓存的诱惑与风险」「边界与多租户」「评测」「常见误区」各节。
[^infer-kv-compression]: 35-infer-kv-compression.md，《KV Cache 压缩：量化、驱逐与共享》——「跨请求共享」「驱逐与压缩」「实践建议」「评测方法」各节。
[^kv-cache-mem]: 09-arch-kv-cache.md，《KV Cache：显存占用、压缩与复用》——「复用：前缀缓存」「计算公式与量级」「结构变体对缓存的影响」「压缩手段」「常见误区」「实践建议」各节。
[^infer-serving-engines]: 31-infer-serving-engines.md，《推理引擎：vLLM、SGLang、TensorRT-LLM 的取舍》——「三个引擎的定位」「连续批处理、分页 KV 与前缀缓存」「常见误区」各节。
[^infer-paged-attn]: 32-infer-paged-attention.md，《PagedAttention 与连续批处理》——「分页：块表与按需分配」「常见误区」「对 TTFT 与 TPOT 的影响」各节。
