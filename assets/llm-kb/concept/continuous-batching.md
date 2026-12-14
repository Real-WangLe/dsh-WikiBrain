---
type: Concept
title: 连续批处理（Continuous Batching）
description: 以「每一步」而非「每个请求」为调度单位：请求生成完即退出、等待队列的新请求在下一步补入，避免批内长请求让 GPU 空转；收益与请求长度方差正相关，代价是抢占与公平性权衡、TPOT 抖动，chunked prefill 与 prefill/decode 分离用于缓解；容量规划需先定 SLO 再找满足 SLO 的最大吞吐。
tags:
  - 推理引擎
  - 批调度
  - 吞吐
  - 尾延迟
  - KV cache
  - 抢占与公平性
  - 容量规划
  - SLO
  - 压测
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:49:05+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:50:24+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:09:38+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T14:51:47+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T13:55:30+08:00
  - by: human:reviewer
    at: 2026-12-14T15:16:21+08:00
x-wiki-brain-content-hash: sha256:8b3f6432981614176fd81ecf166f892f68c5f8f1bd37dc966b3fb5d56a68b43a
sources:
  - id: vllm-engine
    resource: /raw/81-entity-vllm.md
    title: 81-entity-vllm.md
  - id: infer-capacity-planning
    resource: /raw/39-infer-capacity-planning.md
    title: 39-infer-capacity-planning.md
  - id: infer-paged-attn
    resource: /raw/32-infer-paged-attention.md
    title: 32-infer-paged-attention.md
  - id: infer-serving-engines
    resource: /raw/31-infer-serving-engines.md
    title: 31-infer-serving-engines.md
---

# 连续批处理（Continuous Batching）

## 现象

- 静态批处理要求一批请求同进同出，实际被最慢的那条拖住：一个短问答和一段长生成放在一起，短请求结束后那部分算力就空转，而解码阶段本就受显存带宽限制[^vllm-engine][^infer-paged-attn]。
- 批内混有长请求时，已生成完的短请求仍占着批次槽位，表现为吞吐上不去、尾延迟被拉长[^infer-serving-engines]。
- 同一个模型换一个推理引擎，吞吐差两三倍、尾延迟差一个数量级都很常见，批调度策略是其中一项关键变量[^infer-serving-engines]。
- 交互式产品的体验由首 token 延迟（Time To First Token, TTFT）与 P99 决定，批调度不当最先恶化的就是这两项指标[^infer-serving-engines]。
- 延迟与吞吐强耦合：批开大吞吐上去、延迟下来，不存在「都要」的配置；所以收益不能只看 tokens/s，要看满足服务等级目标（Service Level Objective, SLO）的有效吞吐[^infer-capacity-planning]。

## 可能原因

- 调度单位是「每个请求」而不是「每一步」：请求一旦入批就占位到整批结束，批内序列长度不齐时，短请求的算力被长请求拖住[^infer-serving-engines]。
- 连续批处理（也叫迭代级调度）把调度单位改成「每一步」：每步 decode 后检查谁出了结束符，释放它的块并移出运行集，再从等待队列补进新请求（受空闲 KV 块数约束），GPU 始终满批[^infer-paged-attn]。
- [vLLM](../entity/vllm.md) 是这套思路的代表实现：2023 年由加州大学伯克利分校研究团队提出，最初目的就是验证 PagedAttention 能否把服务吞吐拉起来，其取向是「把显存利用率当作一等公民」——先解决 KV cache 怎么放，再谈算子怎么快，设计围绕块表、回收、共享、前缀复用展开[^vllm-engine]。
- 显存碎片是另一半原因：早期实现按请求的最大可能长度一次性预留连续显存，而输出长度事先不可知，实测真正用于存放 KV 的显存常常不到分配量的一半，而 KV 恰好是并发上限的决定因素，浪费一半等于并发砍半[^vllm-engine]。两个问题指向同一个答案：把显存管细，把批次管活[^vllm-engine]。
- 收益与请求长度分布的方差正相关：长度整齐时提升有限，长短混杂的真实流量下吞吐提升常常是数倍[^infer-paged-attn]。
- 代价是调度器复杂、每步都要重组 batch；新请求的 prefill 会和已有请求的 decode 混在一起，造成每 token 输出时间（Time Per Output Token, TPOT）抖动，chunked prefill 与 prefill/decode 分离就是为缓解这一冲突出现的[^infer-paged-attn]。
- 显存不够时必须有抢占：把牺牲者的 KV 丢掉重算（recompute）或换到 CPU（swap，受 PCIe 带宽限制）；重算适合短序列，换出适合长序列且主机内存充足的情况[^infer-paged-attn]。
- 调度策略直接影响公平性：纯先来先服务简单，但一个超长请求会拖住后面所有短请求；按 token 计费的公平调度、SLO 感知调度、给交互请求更高优先级的分层队列都是常见做法；排队时间要计入 TTFT，很多团队只优化 prefill 计算，却忽略了请求在队列里等的那几百毫秒[^infer-paged-attn]。
- 它已是现代引擎的公共底座之一，与 [PagedAttention](../concept/paged-attention.md)（KV cache 切成固定大小块、用块表做逻辑到物理映射）和 [前缀缓存（Prefix Caching）](../concept/prefix-caching.md)（对 token 前缀分块哈希、命中即复用已有 KV 跳过 prefill）配套使用[^infer-serving-engines]。块大小常见 16 或 32 个 token，写满一块再要下一块，最后一块最多浪费不到一个块；块小则块表长、元数据显存上升，块大则内部碎片变大，常见取值在 16 到 64 之间，要按序列长度分布调[^infer-paged-attn]。
- 对延迟指标要分开看：分页本身不改变 prefill 计算量，TTFT 主要受排队与 prefill 长度影响，块表间接寻址让 attention kernel 多一次索引，通常只有个位数百分比开销；TPOT 同时受批大小与 KV 读取量影响，批越大每步读的 KV 越多、单步越慢，所以「吞吐优先」与「延迟优先」是两个不同的批上限配置[^infer-paged-attn]。
- 与编译优化相互牵制：decode 每步只做几十微秒计算，kernel launch 开销占比高，主流引擎用 CUDA Graph 把一步 decode 的整串 kernel 捕获重放；难点在动态 shape——批大小与序列长度每步都在变，实践中要按桶 padding 或维护多张图，prefill 因形状差异过大通常不捕获[^infer-serving-engines]。连续批处理带来的每步形状抖动，正是这类编译期优化要额外处理的成本。
- 衡量口径要换成「满足 SLO 的有效吞吐」：峰值吞吐与有效吞吐必须分开报，用峰值吞吐评估批调度，会把一个跑不动交互场景的配置当成好配置[^infer-capacity-planning]。缓解 TPOT 抖动的两条路线在文献里有对应工作：Sarathi-Serve 用 chunked prefill 把长 prefill 切块混入 decode 步，DistServe 直接把 prefill 与 decode 拆到不同实例上、按 goodput 优化[^infer-capacity-planning]。

## 排查入口

1. 先确认引擎是否启用了连续批处理 / in-flight batching：TensorRT-LLM 以 in-flight batching 的名义提供该能力，vLLM 与 SGLang 同样把它作为基础机制[^infer-serving-engines]。
2. 再看负载形态：多轮对话、共享长系统提示、批量抽取这类前缀重合度高的负载，先查前缀缓存命中率，再谈批调度收益[^infer-serving-engines]；命中率低时哈希与比对反而成为额外开销，且缓存本身要占显存，可能挤掉 KV 空间[^infer-paged-attn]。
3. 用真实长度分布压测：用统一的 512/512 压测会把连续批处理的收益系统性地低估[^infer-paged-attn]；真实流量的输入长度常呈双峰（短问答 + 长文档），输出长度重尾[^infer-capacity-planning]。
4. 不要拿厂商 benchmark 的数字直接做容量规划——那些数字通常在理想 prompt 长度、无并发竞争、关闭采样的条件下取得，搬到线上会严重高估[^infer-serving-engines]；压测口径上的坑见 [服务压测的常见误区](../concept/serving-benchmark-pitfalls.md)。
5. 只看 tokens/s 不看 TTFT 与 P99 会误判[^infer-serving-engines]；所有指标都要报 P50/P90/P99，均值会掩盖尾延迟[^infer-capacity-planning]。
6. 先测出满足 SLO 的最大并发，再在这个并发下压吞吐；反过来做，会得到一个跑不动交互场景的配置[^infer-paged-attn]。
7. 显存紧张时检查抢占策略：牺牲者怎么选、用重算还是换出、排队时间是否计入 TTFT，这几项直接决定短请求会不会被超长请求拖死[^infer-paged-attn]。
8. 用开环到达压测：闭环压测（固定并发数、上一个完成再发下一个）会掩盖排队，测不出过载点；要用泊松或恒定速率到达，逐步加压到延迟拐点[^infer-capacity-planning]。分阶段压：先固定并发扫延迟曲线找出 SLO 边界，再用固定到达率测可持续请求速率，最后做过载测试，看系统在一点五倍、两倍负载下是延迟线性上升还是雪崩[^infer-capacity-planning]。
9. 粗算并发用利特尔法则：并发 ≈ 到达率 × 平均驻留时间[^infer-capacity-planning]。队列必须有上限——队列无上限等于延迟无上限，要设排队上限与准入控制，超出就快速失败或降级[^infer-capacity-planning]。
10. 查「幽灵请求」：客户端断开后服务端要真正取消请求并释放 KV，否则会持续占显存，移动端弱网场景尤其明显[^infer-capacity-planning]。扩容要把模型加载与预热算进去：冷启动几十秒到几分钟，扩容必须提前触发[^infer-capacity-planning]。长上下文请求单独设配额：其首 token 延迟可能是短请求的几十倍，混在同一队列里会拖垮短请求的 SLO[^infer-capacity-planning]。
11. 决策前用自己的流量分布做一轮 A/B 压测，统一指标口径（模型版本、量化、并行度、长度分布），并保留随时切回的能力[^infer-serving-engines]；口径不同，数字不可比[^infer-capacity-planning]。批上限、桶 padding 的具体档位等参数，原文未给出数值，需按实际引擎文档与压测结果确定。

三个引擎的定位与取舍（vLLM 覆盖面广、SGLang 强在前缀复用与结构化输出、TensorRT-LLM 追求单卡极限性能）见 [31-infer-serving-engines.md](../source/inference-serving-engines.md)[^infer-serving-engines]；vLLM 的来历与「显存优先」取向见 [vLLM](../entity/vllm.md)[^vllm-engine]，跨引擎的整体选型思路见 [推理引擎选型取舍](../concept/inference-serving-engine-tradeoffs.md)。本页关于分页与迭代级调度的细节主要来自 [PagedAttention 与连续批处理](../source/paged-attention-continuous-batching.md)[^infer-paged-attn]；批调度收益最终要落到容量上，整体方法见 [推理容量规划](../concept/inference-capacity-planning.md)，原文为 [39-infer-capacity-planning.md](../source/inference-capacity-planning.md)[^infer-capacity-planning]。

[^vllm-engine]: 81-entity-vllm.md，「它是什么」「它解决的两个问题」「与同类引擎的取舍」各节。
[^infer-paged-attn]: 32-infer-paged-attention.md，「朴素实现的浪费」「分页：块表与按需分配」「连续批处理」「抢占、优先级与公平」「对 TTFT 与 TPOT 的影响」「常见误区」各节。
[^infer-serving-engines]: 31-infer-serving-engines.md，「连续批处理、分页 KV 与前缀缓存」「编译与图优化」「选型清单」「常见误区」各节。
[^infer-capacity-planning]: 39-infer-capacity-planning.md，「指标口径」「瓶颈定位」「压测方法」「过载保护」「常见误区」「延伸阅读」各节。
