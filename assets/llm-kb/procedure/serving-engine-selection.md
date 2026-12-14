---
type: Procedure
title: 推理引擎选型与上线压测流程
description: 按模型支持、硬件、运维、负载形态四项依次判断引擎选型，再用自有流量分布做 A/B 压测并统一指标口径后决策；补充上线前用真实 schema 验证约束解码支持，以及用真实长度分布、开环到达、分阶段与可复现方式压测容量。
tags:
  - 推理引擎
  - 选型
  - 压测
  - 部署
  - 结构化输出
  - 约束解码
  - 容量规划
  - SLO
  - vLLM
  - PagedAttention
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:49:05+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:06:15+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:09:38+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T14:51:47+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T13:59:52+08:00
  - by: human:reviewer
    at: 2026-12-14T15:17:04+08:00
x-wiki-brain-content-hash: sha256:8deec284d109d2b7a3bddabda599ddb7cc8f2bf16fb316c40318b53a0e3b02c2
sources:
  - id: vllm-engine
    resource: /raw/81-entity-vllm.md
    title: 81-entity-vllm.md
  - id: infer-capacity-planning
    resource: /raw/39-infer-capacity-planning.md
    title: 39-infer-capacity-planning.md
  - id: structured-output
    resource: /raw/37-infer-structured-output.md
    title: 37-infer-structured-output.md
  - id: infer-serving-engines
    resource: /raw/31-infer-serving-engines.md
    title: 31-infer-serving-engines.md
---

# 推理引擎选型与上线压测流程

# 适用条件

- 新模型准备上线，或现有服务考虑更换推理引擎（serving engine）时使用本流程。
- 推理引擎是介于模型权重与线上接口之间的一层软件，负责把请求排进批次、管理 KV cache、挑选 attention 与矩阵乘的 kernel、把 token 流式吐回客户端[^infer-serving-engines]。
- 同一个模型换一个引擎，吞吐差两三倍、尾延迟差一个数量级都很常见；它是部署成本里最容易被低估的变量，也是最难事后替换的组件，因此选型要在上线前一次做对[^infer-serving-engines]。
- 三个候选引擎的定位差异见 [推理引擎取舍](../concept/inference-serving-engine-tradeoffs.md)，原始资料摘要见 [推理引擎：vLLM、SGLang、TensorRT-LLM 的取舍](../source/inference-serving-engines.md)。
- 若服务需要稳定输出合法 JSON、SQL 或函数参数，选型还必须把约束解码能力算进去，原理见 [约束解码](../concept/constrained-decoding.md)[^structured-output]。
- 选型结论最终要落到容量上：一台机器能扛多少请求、延迟在什么水位、加卡能不能线性扩展，这三问的答案见 [推理服务容量规划](../concept/inference-capacity-planning.md)，逐项核对用 [推理服务容量规划检查清单](../procedure/inference-capacity-planning-checklist.md)，原始资料摘要见 [容量规划：吞吐、延迟与 SLA](../source/inference-capacity-planning.md)[^infer-capacity-planning]。
- 若候选里包含 vLLM，其定位、机制与调参边界见 [vLLM](../entity/vllm.md)：它 2023 年由加州大学伯克利分校的研究团队提出，最初目的是验证 PagedAttention 这套显存管理方案能否把服务吞吐拉起来，随后演化为社区共建的通用框架；提供 OpenAI 兼容接口，同一套代码可加载数十种模型结构，支持张量并行、量化与多模态输入[^vllm-engine]。

# 步骤

1. **先看模型支持**：确认候选引擎对新架构（MoE、MLA 多头潜在注意力、混合线性注意力、多模态）的上线速度，这直接决定能不能跟上开源节奏[^infer-serving-engines]。
2. **再看硬件**：TensorRT-LLM 强绑定 NVIDIA 且偏向新卡；vLLM 与 SGLang 对 AMD、国产加速卡有路径，但性能会打折[^infer-serving-engines]。
3. **然后看运维**：逐项核对镜像与依赖、K8s 集成、指标导出、灰度与回滚、编译缓存的构建与分发成本[^infer-serving-engines]。
4. **最后看负载形态**：前缀重合高选 SGLang，追求单卡极限选 TensorRT-LLM，多模型混部与快速迭代选 vLLM[^infer-serving-engines]。前缀重合度对成本的影响可参考 [前缀缓存](../concept/prefix-caching.md)。
5. **用自有流量分布做一轮 A/B 压测**：统一指标口径（模型版本、量化、并行度、长度分布）后再决策[^infer-serving-engines]。压测口径的常见坑见 [推理服务压测常见误区](../concept/serving-benchmark-pitfalls.md)。
6. **先定 SLO，再找满足 SLO 的最大吞吐**：LLM 服务的延迟与吞吐强耦合，同一套硬件批开大吞吐上去、延迟下来，不存在「都要」的配置；所以规划的核心不是算峰值，而是先定服务等级目标（Service Level Objective, SLO），再找满足 SLO 的最大吞吐[^infer-capacity-planning]。
7. **用真实的长度分布压测**：固定 512 输入、512 输出测出来的数字没有意义；真实流量的输入长度常呈双峰（短问答 + 长文档），输出长度重尾[^infer-capacity-planning]。
8. **用开环到达加压**：闭环压测（固定并发数、上一个完成再发下一个）会掩盖排队，测不出过载点；要用泊松或恒定速率到达，逐步加压到延迟拐点[^infer-capacity-planning]。
9. **分阶段测**：先固定并发扫延迟曲线，找出 SLO 边界；再用固定到达率测可持续请求速率；最后做过载测试，看系统在一点五倍、两倍负载下的行为——是延迟线性上升，还是雪崩[^infer-capacity-planning]。
10. **保证可复现**：固定 prompt 集与采样参数，记录版本；换引擎、换量化、换卡之后必须重测，不能外推[^infer-capacity-planning]。
11. **上线前用真实 schema 验证约束解码支持**：把线上实际使用的 JSON Schema 在候选引擎上跑一遍，重点看递归引用（`$ref` 自引用）、联合类型、正则后行断言这些支持差异大的特性；不同实现的支持范围差别很大，不能假设「所有引擎都支持任意 schema」[^structured-output]。
12. **保留随时切回的能力**：切换方案必须包含回退路径，避免被单一引擎锁死[^infer-serving-engines]。
13. **三问都模糊时把 vLLM 当默认起点**：取舍可简化成三问——模型结构是否足够新、硬件是否只有一家供应商可选、前缀重合度是否高；三者都模糊时，vLLM 的覆盖面和生态让它成为默认起点[^vllm-engine]。
14. **核对分页 KV 的实现与块大小**：分页 KV 是 vLLM 的底座，引擎把 KV cache 切成固定大小的块，每个请求维护一张块表记录逻辑块到物理块的位置，写满一块再申请下一块，碎片从「按序列」降到「按块」，最后一块最多浪费不到一个块的容量；块表还让共享变便宜，同一前缀的多次采样、束搜索的分支可以指向同一批物理块，写入时再做复制[^vllm-engine]。原理见 [PagedAttention](../concept/paged-attention.md)。
15. **核对前缀缓存的实际命中率**：前缀缓存建在分页 KV 与连续批处理之上，对块内的 token 序列做哈希，命中的块复用已有 KV、跳过这段 prefill，多轮对话与固定系统提示这类负载天然受益；但收益高度依赖前缀稳定性，系统提示里塞了时间戳或请求标识、检索片段顺序又每次都不同，命中率会掉到很低，缓存白占显存还拖慢查表[^vllm-engine]。
16. **按顺序调启动参数**：先定长度上限，再定并发与预算，最后调块大小[^vllm-engine]。显存占用比例是预算参数，引擎按它推算能放多少 KV 块，给满会把临时张量的余量吃掉；同时在跑的请求数上限与平均序列长度共同决定 KV 峰值，是最容易调过头的旋钮；单步 token 预算约束 prefill 与 decode 的混排比例；最大序列长度设得过大，峰值随之抬升[^vllm-engine]。原文给出的启动示例为 `vllm serve <model> --tensor-parallel-size 2 --max-model-len 32768 --max-num-seqs 256 --enable-prefix-caching`，多卡用张量并行、跨机用流水线并行，接入侧通常走兼容协议以沿用既有 SDK 与网关[^vllm-engine]。

选型时可对照原文给出的三维度差异表[^infer-serving-engines]：

| 维度 | vLLM | SGLang | TensorRT-LLM |
| --- | --- | --- | --- |
| 强项 | 模型覆盖、生态、易上手 | 前缀复用、结构化输出 | 单卡极限性能 |
| 代价 | 抽象多、极限场景要改代码 | 生态相对小 | 编译与版本耦合 |
| 硬件 | NVIDIA/AMD/CPU 都有路径 | 以 NVIDIA 为主 | 仅 NVIDIA |

压测前先把指标口径统一，否则数字不可比[^infer-capacity-planning]：

| 指标 | 定义与口径 |
| --- | --- |
| 首 token 延迟（TTFT） | 从请求发出到第一个 token 返回，包含排队、prefill、首 token 采样；对话类产品最敏感 |
| 每 token 输出时间（TPOT） | 常按「（总时长 − TTFT）÷（输出 token 数 − 1）」计算 |
| token 间隔（ITL） | 相邻两个 token 的间隔；批处理稳定时与 TPOT 接近，但 ITL 的高分位更能反映卡顿 |
| 吞吐 | 要区分输入 token/s 与输出 token/s（二者成本差一个量级），还要区分峰值吞吐与「满足 SLO 的有效吞吐」，后者才是容量规划该用的数 |
| 并发 | 在飞请求数；用利特尔法则粗算：并发 ≈ 到达率 × 平均驻留时间 |

所有指标都要报分位数（P50/P90/P99），均值会掩盖尾延迟；并且必须写清口径：模型、量化、并行度、批上限、缓存命中率、输入输出长度分布、是否流式[^infer-capacity-planning]。

**瓶颈定位**：压测数字不达标时先分清四类瓶颈——算力受限（prefill 与大 batch 矩阵乘，计算单元利用率接近峰值）、显存带宽受限（小 batch 的 decode，理论上限可粗估为每秒 token 数 ≈ 显存带宽 ÷ 每 token 需读取的字节数）、KV 容量受限（KV 块使用率接近满格、排队变长、频繁抢占）、调度与通信（张量并行 all-reduce、专家并行 all-to-all、CPU 侧分词与调度开销、网关序列化）。实操上先看队列长度与 KV 块使用率，再看计算利用率与带宽，最后拆解单步耗时[^infer-capacity-planning]。

# 注意

- **不要拿厂商 benchmark 的数字直接做容量规划**：那些数字通常在理想 prompt 长度、无并发竞争、关闭采样的条件下取得，搬到线上会严重高估[^infer-serving-engines]。
- **不要只看 tokens/s**：还要看首 token 延迟（Time To First Token, TTFT）与 P99，交互式产品的体验由首字延迟和尾延迟决定[^infer-serving-engines]。
- **不要以为换引擎能解决一切**：量化方案、批上限、前缀缓存命中率对成本的影响往往比引擎本身更大[^infer-serving-engines]。
- 评估引擎的编译与图优化能力时注意：主流引擎用 CUDA Graph 把一步 decode 的整串 kernel 捕获重放，但 prefill 因为形状差异过大通常不捕获；这些优化的共同前提是「形状稳定」[^infer-serving-engines]。
- 连续批处理、分页 KV（PagedAttention）与前缀缓存已是现代引擎的公共底座，选型时不应把它们当作某一家引擎的独有优势[^infer-serving-engines]。
- **分页不是免费的**：块表把 attention 的寻址变成间接访问，kernel 要按块 gather，块太小则元数据开销上升，块太大则尾部浪费增加，块大小需要按负载实测，没有普适最优值[^vllm-engine]。
- **调度复杂度是真实成本**：每步重组批次、prefill 与 decode 混跑，会让每 token 输出时间抖动；抢占带来的重算会放大尾延迟（丢掉某条请求的 KV 后重算适合短序列，换到主机内存适合长序列）[^vllm-engine]。
- **显存碎片是选型的原始动机**：早期实现按请求的最大可能长度一次性预留连续显存，而输出长度事先不可知，留多了浪费、留少了要搬迁；实测里真正用于存放 KV 的显存常常不到分配量的一半，而 KV 恰好是并发上限的决定因素，浪费一半等于并发砍半[^vllm-engine]。
- **静态批处理会被最慢的请求拖住**：一批请求同进同出，一个短问答和一段长生成放在一起，短请求结束后那部分算力就空转，而解码阶段本就受显存带宽限制；连续批处理把调度单位改成每一步，收益与长度分布的方差正相关，长短混杂的真实流量下吞吐提升往往是数倍[^vllm-engine]。
- **约束解码只保证格式，不保证内容**：格式正确与内容正确是两件事，前者可以证明，后者不能；生产上通常是三层——约束生成保证格式、服务端 schema 校验保证结构、业务校验与失败重试保证语义，重试要带上错误信息重新生成[^structured-output]。
- **注意 tokenizer 边界问题**：判断合法性必须按 token 展开后的字符串而非单个字符（存在冒号加引号、逗号加换行这类复合 token）；UTF-8 下一个汉字占三字节，约束作用在字节层还是字符层会直接决定中文能否正常生成；结束符、填充符、角色标记必须显式处理；JSON 的空白与转义规则写不全也会卡住[^structured-output]。
- **约束解码的延迟代价要计入压测**：首 token 时间基本不变（文法只在首次使用时编译一次，属一次性开销），但每 token 要多做一次合法性查表，单步略慢，长输出时累计可观；词表大、schema 复杂时 mask 生成与分数处理的开销明显，需要预编译与缓存[^structured-output]。
- **警惕「合法但错误」**：约束解码可能让模型在无法满足时编造一个合法但错误的值，比自由生成时报错更难发现，因为它看起来完全合规[^structured-output]。
- 缓解手段：schema 尽量宽松（可选字段、允许空值、少用深层嵌套）；只约束关键字段，自由文本部分放开；对超长结构化输出分段生成；先让模型用自然语言推理再输出结构；必要时用「先生成后修复」替代严格约束[^structured-output]。
- **不要用单请求延迟乘以并发数外推吞吐**：二者不是线性关系[^infer-capacity-planning]。
- **不要拿厂商基准测试当容量上限**，也不要只压测不监控：上线后要持续看 TTFT 与 TPOT 分位、队列长度、KV 使用率、错误率；容量规划是持续校准，不是一次性计算[^infer-capacity-planning]。
- **长上下文要单独设配额**：忽略输入长度对 prefill 的影响会踩坑，长上下文请求的首 token 延迟可能是短请求的几十倍[^infer-capacity-planning]。
- **队列无上限等于延迟无上限**：必须设排队上限与准入控制，超出就快速失败或降级，而不是让所有请求一起变慢；降级要有明确的触发阈值与恢复条件（缩短输出长度上限、关闭投机解码与结构化约束、降低检索条数、切到小模型或直接返回缓存答案）[^infer-capacity-planning]。
- **限流按租户与按 token 双重计**：只按请求数限流对长输出无效，按 token 预算更贴近真实成本[^infer-capacity-planning]。
- **超时要端到端**：客户端断开后服务端要真正取消请求并释放 KV，否则「幽灵请求」会持续占显存，移动端弱网场景尤其重要[^infer-capacity-planning]。
- **冷启动要计入扩容决策**：模型加载与预热时间在几十秒到几分钟量级，意味着扩容必须提前触发，不能等延迟已经恶化[^infer-capacity-planning]。

[^vllm-engine]: 81-entity-vllm.md，《vLLM：开源推理引擎与 PagedAttention 的出处》——「它是什么」「它解决的两个问题」「核心机制」「典型用法与配置要点」「边界与代价」「与同类引擎的取舍」各节。
[^infer-serving-engines]: 31-infer-serving-engines.md，《推理引擎：vLLM、SGLang、TensorRT-LLM 的取舍》——「三个引擎的定位」「连续批处理、分页 KV 与前缀缓存」「编译与图优化」「选型清单」「常见误区」各节。
[^structured-output]: 37-infer-structured-output.md，《结构化输出与约束解码》——「基本原理」「tokenizer 边界问题」「工具调用与函数签名」「代价与缓解」「常见误区」各节。
[^infer-capacity-planning]: 39-infer-capacity-planning.md，《容量规划：吞吐、延迟与 SLA》——「指标口径」「瓶颈定位」「压测方法」「过载保护」「常见误区」各节。
