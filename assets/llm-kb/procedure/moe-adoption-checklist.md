---
type: Procedure
title: MoE 模型选型与自建训练检查清单
description: 判断 MoE 是否适合时先看并发规模、显存能否装下总参数、推理框架是否支持专家并行与 all-to-all；自建训练先小规模确认路由不塌缩，选型按容量可行性→成本估算→质量比较的顺序；补充推理侧按专家总参数÷单卡显存判断卸载、按互联带宽与 P99 定批上限、用真实领域混合流量压测并监控丢弃率。
tags:
  - MoE
  - 模型选型
  - 训练
  - 稀疏激活
  - 部署
  - 推理服务
  - 尾延迟
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:47:47+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:50:02+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:04:46+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:24+08:00
  - by: human:reviewer
    at: 2026-12-14T13:59:30+08:00
x-wiki-brain-content-hash: sha256:a69d6c7bc10b9fbea097cb48a65f155ee9deba014a472f7b7b5e8c73fe367fd3
sources:
  - id: moe-inference-serving
    resource: /raw/36-infer-moe-serving.md
    title: 36-infer-moe-serving.md
  - id: dense-vs-sparse
    resource: /raw/04-arch-dense-vs-sparse.md
    title: 04-arch-dense-vs-sparse.md
  - id: moe-sparse-activation
    resource: /raw/03-arch-moe.md
    title: 03-arch-moe.md
---

# MoE 模型选型与自建训练检查清单

## 适用条件

本清单用于两类场景：一是评估一个 [混合专家（MoE）](../concept/mixture-of-experts.md) 模型是否适合自己的部署条件；二是自建 MoE 训练时，在放大规模之前做前置确认。原文的实践建议是：判断一个 MoE 模型是否适合，先看三件事——并发是否足够大、显存能否装下总参数、推理框架是否支持专家并行与 all-to-all[^moe-sparse-activation]。

选型的背景判断（稠密与稀疏各自把成本压在哪里）见 [稠密与稀疏的取舍](../concept/dense-vs-sparse-tradeoffs.md)，原始资料见 [稠密模型 vs 稀疏专家模型：容量、成本与取舍](../source/dense-vs-sparse-moe.md)[^dense-vs-sparse]。推理服务侧的切分、通信与尾延迟细节见 [MoE 推理：专家并行、all-to-all 与尾延迟](../source/moe-inference-serving.md)[^moe-inference-serving]。

## 步骤

1. 估算并发规模。batch 小的时候专家利用率低，稀疏化的收益会打折；并发不够大时不要指望 MoE 带来成本优势[^moe-sparse-activation]。
2. 核对显存口径。稀疏激活省的是每 token 的计算量与权重读取量，不是静态的权重占用，显存始终要看总参数；装不下就得走专家卸载，延迟不可控[^moe-sparse-activation]。
3. 确认推理框架能力。框架需要支持 [专家并行](../concept/moe-expert-parallelism.md) 与 all-to-all 通信，否则专家分布到多设备后无法正常收发 token[^moe-sparse-activation]。
4. 分开估算算力与显存。算力看激活参数，显存看总参数；把总参数当成激活参数来估算是最常见的错误[^moe-sparse-activation]。
5. 评估通信与尾延迟。all-to-all 的通信量与「每 token 选中的专家数 × hidden 维度」成正比，跨节点时会成为瓶颈；一个 batch 里只要有一个专家过载，整批都要等它，负载不均表现为长尾延迟而平均值看起来正常[^moe-sparse-activation]。
6. 自建训练先做小规模实验，确认路由不会塌缩，再放大规模[^moe-sparse-activation]。
7. 若小规模实验中出现「赢者通吃」（热门专家过载丢 token、冷门专家几乎不更新），按 [MoE 负载均衡](../concept/moe-load-balancing.md) 的三类对策处理：负载均衡损失、路由器 z-loss、容量与路由策略调整[^moe-sparse-activation]。
8. 先分清三个量再填表：总参数决定权重文件大小与加载所需显存/内存，激活参数决定每 token 的浮点运算量（每 token 计算量约等于 2 × 激活参数，训练时再加约两倍用于反向）；看到「某模型有几百 B 参数」必须先问是总参数还是激活参数，否则算力和显存估算会错一个数量级[^dense-vs-sparse]。
9. 按「容量可行性 → 成本估算 → 质量比较」的顺序做选型：先筛能不能装下，再估每百万 token 的显存占用与通信开销，最后才比质量；顺序反了很容易被榜单分数带偏[^dense-vs-sparse]。
10. 按部署形态分流：高吞吐、批量大、显存充足时 MoE 更划算（大批量能把专家喂满、摊薄路由开销）；低延迟、单请求、边缘设备用稠密更合适；显存卡死在某个上限时，宁可要一个能装下的稠密模型，也不要一个要卸载的 MoE；需要频繁微调时稠密模型的工具链（LoRA、量化、蒸馏）成熟得多[^dense-vs-sparse]。
11. 比质量时用两个维度分别对标：同等激活参数（同等算力）下的质量，以及同等显存占用下的质量，两个维度的结论可能相反[^dense-vs-sparse]。
12. 推理部署先算「专家总参数量 ÷ 单卡显存」，据此决定需不需要卸载[^moe-inference-serving]。
13. 再看互联带宽能否撑住专家并行的 all-to-all：每个 MoE 层两次 all-to-all（分发、回收），层数越多通信量越大；EP 的 all-to-all 通信量与「token 数 × top-k × 隐藏维度」成正比，且分布不规则、更难打满带宽，而张量并行每层一到两次 all-reduce、通信量只与隐藏维度成正比；同一台机器内的 NVLink 域与跨机网络效率差一个量级[^moe-inference-serving]。
14. 最后按 P99 而不是均值定批上限[^moe-inference-serving]。
15. 压测必须用真实领域混合的流量；纯英文通用语料会把路由不均的问题完全掩盖，上线后遇到第一个专业领域查询密集的时段就会暴露[^moe-inference-serving]。
16. 上线后监控丢弃率——它是最直接的质量风险指标，也是唯一能在线上看到的路由异常信号[^moe-inference-serving]。

## 注意

- 辅助损失有副作用：权重太大时路由会被强行摊平，专家失去专业化，模型退化成「多个小 FFN 的平均」[^moe-sparse-activation]。
- 容量因子与 token 丢弃主要出现在训练阶段：容量 ≈ 容量因子 × 总 token 数 / 专家数，超出容量的 token 直接走残差绕过该层；主流推理引擎在解码时按实际路由计算，一般不设固定容量、也不丢 token[^moe-sparse-activation]。
- 训练稳定性要预留余量：路由是离散选择，梯度只能通过被选中专家的门控权重回传，加上辅助损失、容量截断和混合精度，MoE 对超参比稠密模型敏感得多；多数实现会用 FP32 计算路由分数[^moe-sparse-activation]。
- 工具链与存储要提前确认：所有专家都必须常驻显存或可快速换入，checkpoint 体积按总参数量算，微调与量化工具链对 MoE 的支持常落后于稠密模型[^moe-sparse-activation]。
- 不要默认 MoE 一定比稠密模型便宜：它省计算但更吃显存和通信[^moe-sparse-activation]。
- 专家粒度是设计变量：专家越多、每个越小，组合空间越大，但路由也越难学好；常见设置是每个 token 选 k = 1 或 2 个专家[^moe-sparse-activation]。
- 同等算力下的容量差异要按规模看：固定每 token 计算量时 MoE 可以把总参数堆得更大、记忆容量更大；多数公开实验的定性结论是较大规模上同等计算预算的稀疏模型优于稠密模型且规模越大优势越明显，但在小规模、低算力区间稀疏化收益不明显，甚至因为路由学不好而更差；这类对比对数据、训练配方、路由超参非常敏感，不能外推成「MoE 一定更强」[^dense-vs-sparse]。
- 推理侧的理论优势有两个前提：MoE 只读激活的专家，解码理论访存量低于同总参数的稠密模型，但前提是所有专家都能被访问到（装不下就要卸载，跨 PCIe 或网络搬运权重的延迟往往吃掉全部收益），且分布式部署的 all-to-all 通信不成为新瓶颈（稠密模型只需 all-reduce 梯度或激活）[^dense-vs-sparse]。
- 训练侧同理：MoE 的显存峰值按总参数算，通信按 token 路由算，二者都比同激活参数的稠密模型高[^dense-vs-sparse]。
- 三个常见误区：把 MoE 当成「免费扩容」（它省的是计算，不是显存）；用总参数去对标稠密模型的能力；忽略批大小——MoE 的经济性高度依赖 batch 把专家填满，在线服务里请求稀疏、长短不一，实际收益常低于 benchmark 数字[^dense-vs-sparse]。
- 批内路由不均不会因为训练时的辅助损失而消失：辅助损失只保证长期平均均衡，单个 batch 内仍可能严重倾斜（一批请求里突然来了大量代码或中文，对应专家被打爆、其余专家闲置）；MoE 层的完成时间由最热的专家决定，于是平均利用率看起来不错、P99 却很难看[^moe-inference-serving]。
- 尾延迟还有木桶效应：一张卡上有热专家，整层的 all-to-all 都要等它，即使别的卡很闲[^moe-inference-serving]。
- 路由不均的四类缓解手段：容量因子（限制每个专家最多处理多少 token，溢出部分丢弃或走替代路径）、专家复制（热专家在多个设备上放副本，路由时二次分流）、动态路由（按队列长度把 token 改派到次优专家）、请求级调度（把领域相近的请求错开，避免同一批全压在同一组专家上）[^moe-inference-serving]。
- 卸载与分层放置的代价是换入延迟与 PCIe 带宽：常见做法是热专家常驻 GPU、冷专家放主机内存甚至本地盘，部分推理框架支持把若干专家留在 CPU 上计算；低 QPS、离线批处理能接受，在线高并发下必须靠预取（按上一层的路由预测下一层需要哪些专家）与热度缓存，否则换入会成为主导延迟；另一类方案是只用一部分专家做近似（跳过冷专家），用质量换显存[^moe-inference-serving]。
- 容量因子在推理侧要谨慎：容量因子是「每个专家最多处理 容量因子 × 平均 token 数」的上限，训练时丢弃是常规操作（为的是固定形状），推理时被丢弃的 token 少算了一部分专家、输出质量下降，长尾输入受影响最大；在线服务建议优先不丢弃（动态容量、溢出到次优专家、或允许专家队列变长并接受尾延迟上升），离线批处理可以用丢弃换吞吐与显存稳定[^moe-inference-serving]。
- 通信优化的工程手段是重叠与拓扑感知：把 all-to-all 与专家计算分块流水（先算已到达的块）、用双缓冲、把通信拆成更细的粒度；另一条路是拓扑感知路由，让 top-k 专家尽量落在同一台机器内，把跨机通信降下来[^moe-inference-serving]。
- 两个推理侧误区：把 MoE 当成「同样显存下更快的稠密模型」（它省的只是每 token 的计算量与权重读取量，静态权重总量比同激活参数的稠密模型更大，还要额外留出 all-to-all 的通信缓冲，低并发下未必更快）；只看训练时的均衡损失，而推理的批内分布与训练分布并不一致[^moe-inference-serving]。

[^moe-sparse-activation]: 03-arch-moe.md《混合专家（MoE）：稀疏激活、路由与负载均衡》，「实践建议」「为什么稀疏激活能省计算」「工程难点」「容量因子、token 丢弃与负载均衡」「常见误区」「MoE 层的结构」各节。
[^dense-vs-sparse]: 04-arch-dense-vs-sparse.md《稠密模型 vs 稀疏专家模型：容量、成本与取舍》，「三个容易被混淆的量」「同等算力下的容量差异」「显存与通信：MoE 未必更便宜」「部署侧的判断」「常见误区」「实践建议」各节。
[^moe-inference-serving]: 36-infer-moe-serving.md《MoE 推理：专家并行、all-to-all 与尾延迟》，「切分与 all-to-all」「批内路由不均与尾延迟」「卸载与分层放置」「容量因子与丢弃」「实践建议」「常见误区」各节。
