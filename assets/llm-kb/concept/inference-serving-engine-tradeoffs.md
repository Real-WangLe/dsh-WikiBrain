---
type: Concept
title: 推理引擎定位与取舍：vLLM / SGLang / TensorRT-LLM
description: 三个主流推理引擎的定位差异：vLLM 强在模型覆盖与生态、SGLang 强在前缀复用与结构化输出、TensorRT-LLM 强在单卡极限性能，代价分别是抽象层多、生态较小与编译版本耦合；换引擎、换量化或换卡后必须重测容量，不能外推。
tags:
  - 推理引擎
  - vLLM
  - SGLang
  - TensorRT-LLM
  - 选型
  - 部署成本
  - 容量规划
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:49:05+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:09:38+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T14:51:47+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T13:56:28+08:00
  - by: human:reviewer
    at: 2026-12-14T15:16:33+08:00
x-wiki-brain-content-hash: sha256:35168b8d966359d1ebc1b2ee962dea3887bd8defc4b3f1c170980d188826e760
sources:
  - id: vllm-engine
    resource: /raw/81-entity-vllm.md
    title: 81-entity-vllm.md
  - id: infer-capacity-planning
    resource: /raw/39-infer-capacity-planning.md
    title: 39-infer-capacity-planning.md
  - id: infer-serving-engines
    resource: /raw/31-infer-serving-engines.md
    title: 31-infer-serving-engines.md
---

# 推理引擎定位与取舍：vLLM / SGLang / TensorRT-LLM

# 现象

推理引擎（serving engine）是介于模型权重与线上接口之间的一层软件：它负责把请求排进批次、管理 KV cache、挑选 attention 与矩阵乘的 kernel、把 token 流式吐回客户端。同一个模型换一个引擎，吞吐差两三倍、尾延迟差一个数量级都很常见；它是部署成本里最容易被低估的变量，也是最难事后替换的组件[^infer-serving-engines]。

因此「换引擎」经常被当成性能问题的万能解，但实际收益取决于负载形态与运维约束，而不是引擎本身的排名[^infer-serving-engines]。容量数字还与口径强绑定：模型、量化、并行度、批上限、缓存命中率、输入输出长度分布、是否流式，任何一项变了数字就不可比[^infer-capacity-planning]。

# 可能原因

## vLLM：覆盖面最广，代价是抽象层多

vLLM 是开源生态里覆盖面最广的一个：它把 PagedAttention 带进主流，模型支持跟得最快，提供 OpenAI 兼容接口，投机解码、量化后端、多模态等能力通过插件与社区方案补齐。代价是抽象层较多，极端场景下需要自己改调度或写 kernel[^infer-serving-engines]。

它的出身也解释了取向：2023 年由加州大学伯克利分校的研究团队提出，最初目的是验证 PagedAttention 这套显存管理方案能否把服务吞吐拉起来，随后演化为社区共建的通用框架；同一套代码可加载数十种模型结构，支持张量并行、量化与多模态输入，是自建推理服务时被引用最多的基线之一[^vllm-engine]。

## vLLM 的机制与代价

vLLM 的设计顺序是「先解决 KV cache 怎么放，再谈算子怎么快」，因此整体围绕「块」展开：块表、回收、共享、前缀复用[^vllm-engine]。它要解决的两个问题指向同一个答案——把显存管细，把批次管活[^vllm-engine]：

- 显存碎片：早期实现按请求的最大可能长度一次性预留连续显存，而输出长度事先不可知，留多了浪费、留少了要搬迁；实测里真正用于存放 KV 的显存常常不到分配量的一半，而 KV 恰好是并发上限的决定因素[^vllm-engine]。
- 吞吐：静态批处理要求一批请求同进同出，实际被最慢的那条拖住，短请求结束后那部分算力空转，而解码阶段本就受显存带宽限制[^vllm-engine]。

机制层面：分页 KV 是底座，每个请求维护一张块表记录逻辑块到物理块的位置，写满一块再申请下一块，碎片从「按序列」降到「按块」，最后一块最多浪费不到一个块的容量；块表还让共享变便宜，同一前缀的多次采样、束搜索的分支可以指向同一批物理块，写入时再做复制[^vllm-engine]。连续批处理是调度层的对应物，调度单位是每一步而不是每个请求，收益与长度分布的方差正相关，长短混杂的真实流量下吞吐提升往往是数倍[^vllm-engine]。前缀缓存建在前两者之上，对块内 token 序列做哈希，命中即复用已有 KV、跳过这段 prefill；显存紧张时还有抢占——丢掉某条请求的 KV 后重算，或换到主机内存，前者适合短序列，后者适合长序列[^vllm-engine]。

配置上，几个参数决定行为边界：显存占用比例是预算参数，引擎按它推算能放多少 KV 块，给满会把临时张量的余量吃掉；同时在跑的请求数上限与平均序列长度共同决定 KV 峰值，是最容易调过头的旋钮；单步 token 预算约束 prefill 与 decode 的混排比例；最大序列长度设得过大，峰值随之抬升。调参顺序是先定长度上限，再定并发与预算，最后调块大小[^vllm-engine]。原文给出的启动示例为 `vllm serve <model> --tensor-parallel-size 2 --max-model-len 32768 --max-num-seqs 256 --enable-prefix-caching`，其中数值仅为示例取值[^vllm-engine]。

代价方面：块表把 attention 的寻址变成间接访问，kernel 要按块 gather，块太小则元数据开销上升、块太大则尾部浪费增加，块大小需要按负载实测，没有普适最优值；前缀缓存的收益高度依赖前缀稳定性，系统提示里塞了时间戳或请求标识、检索片段顺序每次都不同，命中率会掉到很低，缓存白占显存还拖慢查表；调度复杂度也真实存在，每步重组批次、prefill 与 decode 混跑会让每 token 输出时间抖动，抢占带来的重算会放大尾延迟[^vllm-engine]。

## SGLang：前缀复用与结构化输出

SGLang 的差异点在「前缀复用 + 结构化程序」：它用 RadixAttention 把共享相同前缀的请求组织成基数树做缓存复用，结构化输出用压缩的有限状态机加速，并配有面向多步调用的前端。多轮对话、共享长系统提示、批量抽取这类前缀重合度高的负载，它往往更划算；代价是生态相对较小[^infer-serving-engines]。

## TensorRT-LLM：单卡极限性能，代价是编译与版本耦合

TensorRT-LLM 是 NVIDIA 官方路线：离线把模型编译成针对具体 GPU 与精度优化的引擎，做大量算子融合与 in-flight batching，单卡性能上限通常最高。代价是编译耗时长、模型与硬件版本耦合紧、新架构跟进依赖官方，二次开发成本高[^infer-serving-engines]。

## 三者对比

| 维度 | vLLM | SGLang | TensorRT-LLM |
| --- | --- | --- | --- |
| 强项 | 模型覆盖、生态、易上手 | 前缀复用、结构化输出 | 单卡极限性能 |
| 代价 | 抽象多、极限场景要改代码 | 生态相对小 | 编译与版本耦合 |
| 硬件 | NVIDIA/AMD/CPU 都有路径 | 以 NVIDIA 为主 | 仅 NVIDIA |

上表为原文给出的定位对比[^infer-serving-engines]。此外还有 TGI 这一路线：起步早、部署形态简单，适合快速验证与中小规模服务，但分页管理与调度灵活度不如前两者[^vllm-engine]。

## 公共底座：连续批处理、分页 KV 与前缀缓存

这三个机制已是现代引擎的公共底座，差异更多体现在实现成熟度而非有无[^infer-serving-engines]：

- [连续批处理](../concept/continuous-batching.md)的调度单位是「每一步」而不是「每个请求」：某请求生成完就退出，等待队列里的新请求在下一步补进来，GPU 不会因为批内有一个长请求而空转[^infer-serving-engines]。
- [PagedAttention](../concept/paged-attention.md) 把 KV cache 切成固定大小的块，用块表做逻辑到物理的映射，按需分配、可共享，把显存浪费从「按最大长度预分配」压到「最后一块的内部碎片」[^infer-serving-engines]。
- [前缀缓存](../concept/prefix-caching.md)则在前两者之上做跨请求复用：对 token 前缀分块哈希，命中即复用已有 KV，跳过这段 prefill[^infer-serving-engines]。

## 编译与图优化带来的形状约束

decode 阶段每步只做几十微秒的计算，kernel launch 开销占比很高，所以主流引擎都会用 CUDA Graph 把一步 decode 的整串 kernel 捕获下来重放，把 CPU 侧调度开销压下去。难点在动态 shape：批大小与序列长度每步都在变，实践中要按桶 padding 或维护多张图，prefill 因为形状差异过大通常不捕获[^infer-serving-engines]。

其余工作包括算子融合（RMSNorm 与残差、QKV 投影合并、旋转位置编码 RoPE 融合、采样融合）、attention 后端切换（FlashAttention、分页专用 kernel），以及低精度 GEMM 路径。这些优化的共同前提是「形状稳定」，所以引擎的很多设计取舍，本质是在为编译期优化换取可预测的形状[^infer-serving-engines]。

## 引擎差异落在哪类瓶颈上

换引擎能带来多少收益，取决于它优化的是哪一类瓶颈。容量侧把瓶颈分为四类，判断方法各不相同[^infer-capacity-planning]：

- 算力受限：prefill 阶段与大 batch 的矩阵乘，表现为计算单元利用率接近峰值，加 batch 吞吐还涨、延迟也涨[^infer-capacity-planning]。
- 显存带宽受限：小 batch 的 decode，每生成一个 token 要把参与计算的全部权重读一遍，理论上限可粗估为「每秒 token 数 ≈ 显存带宽 ÷ 每 token 需读取的字节数」[^infer-capacity-planning]。
- KV 容量受限：显存被 KV 占满，表现为 KV 块使用率接近满格、排队变长、频繁抢占（重算或换出），吞吐骤降[^infer-capacity-planning]。
- 调度与通信：张量并行的 all-reduce、专家并行的 all-to-all、CPU 侧分词与调度开销、网关序列化，表现为计算单元有空洞、利用率上不去而单步计算本身并不慢[^infer-capacity-planning]。

实操上先看队列长度与 KV 块使用率，再看计算利用率与带宽，最后拆解单步耗时[^infer-capacity-planning]。原文未给出「某个引擎对应改善某一类瓶颈」的定量结论，因此换引擎前应先定位自己卡在哪一类，再实测验证。

# 排查入口

选型或「要不要换引擎」的判断，按以下顺序逐项核对[^infer-serving-engines]：

1. 先看模型支持：新架构（MoE、MLA 多头潜在注意力、混合线性注意力、多模态）的上线速度，直接决定能不能跟上开源节奏。
2. 再看硬件：TensorRT-LLM 强绑定 NVIDIA 且偏向新卡，vLLM 与 SGLang 对 AMD、国产加速卡有路径，但性能会打折。
3. 然后是运维：镜像与依赖、K8s 集成、指标导出、灰度与回滚、编译缓存的构建与分发成本。
4. 最后是负载形态：前缀重合高选 SGLang，追求单卡极限选 TensorRT-LLM，多模型混部与快速迭代选 vLLM。

同一取舍也可以简化成三问：模型结构是否足够新，硬件是否只有一家供应商可选，前缀重合度是否高；三者都模糊时，vLLM 的覆盖面和生态让它成为默认起点[^vllm-engine]。vLLM 本身的定位与参数细节见 [vLLM](../entity/vllm.md)。

容量侧的判断见 [容量规划：吞吐、延迟与 SLA](../concept/inference-capacity-planning.md)：规划的核心不是算峰值，而是先定服务等级目标（Service Level Objective, SLO），再找满足 SLO 的最大吞吐[^infer-capacity-planning]。该页所依据的资料摘要见 [容量规划：吞吐、延迟与 SLA（资料摘要）](../source/inference-capacity-planning.md)。

具体执行步骤见 [推理引擎选型流程](../procedure/serving-engine-selection.md)；机制细节见 [前缀缓存](../concept/prefix-caching.md) 与 [PagedAttention](../concept/paged-attention.md)；本页所依据的资料摘要见 [推理引擎：vLLM、SGLang、TensorRT-LLM 的取舍](../source/inference-serving-engines.md)。

## 换引擎、换量化、换卡之后必须重测

压测方法有一条硬约束：固定 prompt 集与采样参数、记录版本，换引擎、换量化、换卡之后必须重测，不能外推[^infer-capacity-planning]。原因在于引擎的收益高度依赖负载形态，而压测本身也有方法要求[^infer-capacity-planning]：

- 用真实的长度分布：真实流量的输入长度常呈双峰（短问答 + 长文档），输出长度重尾；固定 512 输入、512 输出测出来的数字没有意义[^infer-capacity-planning]。
- 用开环到达：闭环压测（固定并发数、上一个完成再发下一个）会掩盖排队，测不出过载点；要用泊松或恒定速率到达，逐步加压到延迟拐点[^infer-capacity-planning]。
- 分阶段：先固定并发扫延迟曲线找出 SLO 边界，再用固定到达率测可持续请求速率，最后做过载测试，看一点五倍、两倍负载下是延迟线性上升还是雪崩[^infer-capacity-planning]。

## 常见误区

- 拿厂商 benchmark 的数字直接做容量规划。那些数字通常在理想 prompt 长度、无并发竞争、关闭采样的条件下取得，搬到线上会严重高估[^infer-serving-engines]；把厂商基准测试直接当容量上限也是同一类错误[^infer-capacity-planning]。
- 只看 tokens/s 不看首 token 延迟（Time To First Token, TTFT）与 P99，交互式产品的体验由首字延迟和尾延迟决定[^infer-serving-engines]。
- 以为换引擎能解决一切，实际上量化方案、批上限、前缀缓存命中率对成本的影响往往比引擎本身更大[^infer-serving-engines]。
- 用单请求延迟乘以并发数外推吞吐：二者不是线性关系[^infer-capacity-planning]。
- 忽略输入长度对 prefill 的影响：长上下文请求的首 token 延迟可能是短请求的几十倍，必须单独设配额[^infer-capacity-planning]。

稳妥做法是用自己的流量分布做一轮 A/B 压测，统一指标口径（模型版本、量化、并行度、长度分布）后再决策，并保留随时切回的能力[^infer-serving-engines]。所有指标都要报分位数（P50/P90/P99），均值会掩盖尾延迟[^infer-capacity-planning]。

[^infer-serving-engines]: 31-infer-serving-engines.md（推理引擎：vLLM、SGLang、TensorRT-LLM 的取舍）
[^infer-capacity-planning]: 39-infer-capacity-planning.md（容量规划：吞吐、延迟与 SLA）「指标口径」「瓶颈定位」「压测方法」「常见误区」各节
[^vllm-engine]: 81-entity-vllm.md（vLLM：开源推理引擎与 PagedAttention 的出处）「它是什么」「它解决的两个问题」「核心机制」「典型用法与配置要点」「边界与代价」「与同类引擎的取舍」各节
