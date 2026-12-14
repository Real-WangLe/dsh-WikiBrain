# PagedAttention 与连续批处理

这两个机制解决的是同一件事的两面：LLM 服务里 GPU 大部分时间在等显存，而不是在算。PagedAttention 管的是「KV cache 怎么放」，连续批处理（continuous batching）管的是「每一步让谁上 GPU」。两者合起来，把早期推理服务的吞吐抬了一个量级，也构成了今天所有主流引擎的默认配置。

## 朴素实现的浪费

最早的 serving 实现给每个请求按最大序列长度预分配一整块连续显存。问题是 LLM 的输出长度事先未知：留多了浪费，留少了要迁移；不同请求的块长短不一，还会在分配器里留下外部碎片。论文实测在部分负载下，真正用来存 KV 的显存不到分配量的一半。

而 KV cache 恰恰是并发上限的决定因素：浪费一半，等于并发砍半。这条因果链是所有后续优化的出发点——省显存就是提吞吐。

## 分页：块表与按需分配

PagedAttention 借的是操作系统虚拟内存的思路。把 KV cache 切成固定大小的块（常见 16 或 32 个 token 一块），显存里是一堆物理块，每个请求维护一张块表（block table），记录第 i 个逻辑块落在哪个物理块。生成时按需分配：写满一块再要下一块，最后一块最多浪费不到一个块。attention kernel 按块表 gather KV，不再要求物理连续。

好处有三个。一是碎片从「按序列」降到「按块」，利用率接近满格。二是共享变便宜：同一 prompt 的多次采样、beam search 的分支、多轮对话的历史，都可以让多个请求指向同一批物理块，写时复制（copy-on-write）。三是换入换出的粒度小，调度器可以在显存紧张时挪走几个块，而不必搬整条序列。分页解决的是「怎么放」，KV 本身还能再压——量化、驱逐与低秩分解见《KV Cache 压缩：量化、驱逐与共享》一篇。

## 连续批处理

静态批处理要求一批请求同时开始、同时结束，实际是等最慢的那个：一个二十 token 的问答和一段两千 token 的生成放一起，短请求结束后那部分算力就空转。

连续批处理（也叫迭代级调度）把调度单位改成每一步：

```
while 有请求:
    batch = 运行中 + 从等待队列准入的请求   # 受空闲 KV 块数约束
    out = decode_step(batch)              # 每步重新组批
    for r in batch:
        if r.finished: 释放块; 移出运行集
```

每步 decode 后检查谁出了结束符，释放它的块，再从队列补进新请求，GPU 始终满批。收益与请求长度分布的方差正相关：长度整齐时提升有限，长短混杂的真实流量下吞吐提升常常是数倍。

代价是调度器复杂、每步都要重组 batch，而且新请求的 prefill 会和已有请求的 decode 混在一起，造成每 token 输出时间（Time Per Output Token, TPOT）抖动。chunked prefill 与 prefill/decode 分离就是为缓解这一冲突出现的。

## 抢占、优先级与公平

显存不够时必须有抢占：选一个牺牲者，把它的 KV 丢掉（recompute，之后重跑 prefill）或换到 CPU（swap，受 PCIe 带宽限制）。重算适合短序列，换出适合长序列且主机内存充足的情况。

调度策略直接影响公平性。纯先来先服务简单，但一个超长请求会拖住后面所有短请求；按 token 计费的公平调度、服务等级目标（Service Level Objective, SLO）感知调度、给交互请求更高优先级的分层队列，都是常见做法。要点是排队时间要计入首 token 延迟（Time To First Token, TTFT）：很多团队只优化 prefill 计算，却忽略了请求在队列里等的那几百毫秒。

## 对 TTFT 与 TPOT 的影响

分页本身不改变 prefill 的计算量，TTFT 主要受排队与 prefill 长度影响；块表的间接寻址会让 attention kernel 多一次索引，通常只有个位数百分比的开销。

TPOT 则同时受批大小与 KV 读取量影响：批越大，每步要读的 KV 越多，单步越慢。所以「吞吐优先」和「延迟优先」在同一个引擎里是两个不同的批上限配置，不能一套参数打天下。实践上先测出满足 SLO 的最大并发，再在这个并发下压吞吐；反过来做，会得到一个跑不动交互场景的配置。

## 常见误区

把块大小设得越小越好是错的：块小则块表长、索引开销与元数据显存上升；块大则内部碎片变大。常见取值在 16 到 64 之间，要按序列长度分布调。

另一个误区是以为开了前缀缓存就一定快。命中率低时，哈希与比对反而成为额外开销，且缓存本身要占显存，可能挤掉 KV 空间。命中条件、淘汰策略与多租户边界见《前缀缓存与语义缓存》一篇。

第三个误区是忽视「长度方差」。评估调度效果必须用真实的输入输出长度分布，用统一的 512/512 压测，连续批处理的收益会被系统性地低估。

## 延伸阅读

- Efficient Memory Management for Large Language Model Serving with PagedAttention
- Orca: A Distributed Serving System for Transformer-Based Generative Models
- Taming Throughput-Latency Tradeoff in LLM Inference with Sarathi-Serve
- SGLang: Efficient Execution of Structured Language Model Programs
