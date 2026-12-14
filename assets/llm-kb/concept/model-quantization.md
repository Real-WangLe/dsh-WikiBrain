---
type: Concept
title: 模型量化：PTQ/QAT、W4A16/W8A8 与 GPTQ/AWQ/FP8
description: 推理量化的基本记法与三条主流路线：PTQ/QAT、W4A16/W8A8、GPTQ/AWQ/GGUF/FP8 的适用场景与代价；补充端侧场景下 4 比特权重配较高精度激活的常见折中，以及压到 2 至 3 比特需量化感知训练或对敏感层保留高精度；并从效率主线看量化的定位与分场景配置。
tags:
  - 量化
  - 推理优化
  - GPTQ
  - AWQ
  - FP8
  - 显存
  - 端侧推理
  - 推理效率
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:59:01+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:13:13+08:00
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:51:51+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:06+08:00
x-wiki-brain-content-hash: sha256:497db1f4ce791d4cef7eaaef060b8c00cced1946ed73334d5c568af18be58173
sources:
  - id: frontier-agenda-2026
    resource: /raw/79-frontier-research-agenda.md
    title: 79-frontier-research-agenda.md
  - id: frontier-on-device
    resource: /raw/75-frontier-on-device.md
    title: 75-frontier-on-device.md
  - id: infer-quant
    resource: /raw/34-infer-quantization.md
    title: 34-infer-quantization.md
---

# 模型量化：PTQ/QAT、W4A16/W8A8 与 GPTQ/AWQ/FP8

# 现象

- 量化是用更少的比特表示权重或激活，把显存占用与带宽需求同时压下来；对推理来说主要意义往往不在算力——低比特矩阵乘的算力收益要硬件原生支持才兑现——而在于「同样的卡能放更大的模型、更多的 KV、更大的批」[^infer-quant]。
- 正因如此，4bit 权重量化在单卡部署里几乎成了默认选项[^infer-quant]。
- 精度退化通常先伤长尾：绝大多数样本几乎无损，少数难例明显变差，用均值评估会把这件事抹平[^infer-quant]。
- 困惑度对中小幅度的质量退化不敏感：4bit 模型困惑度涨一两个百分点时，代码通过率可能已经掉了好几个点[^infer-quant]。
- 「量化后一定更快」不成立：取决于硬件是否有对应的低比特指令、当前瓶颈在带宽还是算力。小 batch 的 decode 场景 4bit 几乎稳赚；大 batch 的 prefill 场景收益可能为零甚至为负[^infer-quant]。
- 端侧解码阶段多为访存受限，实际速度常由内存带宽而非峰值算力决定，这解释了为什么量化对小模型提速明显[^frontier-on-device]。
- 端侧内存由模型权重、键值缓存、运行时开销三者叠加；权重常被量化到 4 比特甚至更低，键值缓存随上下文长度线性增长，长对话是端侧最容易内存不足的地方[^frontier-on-device]。
- 放在技术前沿的三条主线里看，量化属于「效率」这条线：推理时计算需要更长的生成、Agent 需要更多轮次与工具调用，两者的成本都要靠效率进步来买单[^frontier-agenda-2026]。

# 可能原因

## 记法：权重比特 + 激活比特

按量化对象分，记法通常是「权重比特 + 激活比特」：W4A16 表示权重 4bit、激活仍为 16bit（weight-only），W8A8 表示两者都 8bit。还有一类只针对 KV cache 的量化，与权重解耦、单独调参[^infer-quant]。

## PTQ 与 QAT

- 训练后量化（Post-Training Quantization, PTQ）：在权重训练完成后，用一小批校准数据统计范围、确定缩放因子，不需要反向传播；便宜、可流水线化，是当前主流[^infer-quant]。
- 量化感知训练（Quantization-Aware Training, QAT）：在训练中插入伪量化节点，让模型学会适应量化误差，精度更好，但要重训、成本高，多用于极低比特或端侧固定模型[^infer-quant]。

## 端侧场景的量化折中

- 端侧落地常见配方是三层压缩：选小模型、量化、蒸馏；量化最常用训练后量化，4 比特权重配较高精度激活是常见折中；压到 2 至 3 比特时精度损失明显，需要量化感知训练或对敏感层保留高精度[^frontier-on-device]。
- 三者不是简单叠加：量化会放大蒸馏时学到的错误模式；蒸馏数据若与端侧真实任务分布不符，小模型会在关键场景掉点。建议按「先蒸馏定型、再量化压缩、最后在目标设备上端到端评测」的顺序推进[^frontier-on-device]。
- 端侧算力来自 CPU、GPU、神经网络处理器（Neural Processing Unit, NPU）以及数字信号处理器（Digital Signal Processor, DSP）等，算子覆盖是现实问题：某个注意力变体或激活函数在专用单元上没有高效实现，就会退回 CPU，性能骤降[^frontier-on-device]。

## 效率视角下的量化定位

- 效率进步来自多个层面：结构上的稀疏化（混合专家让每次前向只激活部分参数）、量化（把权重与激活压到 8 位甚至 4 位，低精度训练与推理）、注意力与缓存优化（分页管理、前缀复用、稀疏注意力）、解码加速（投机解码、并行解码），以及服务系统的调度与批处理[^frontier-agenda-2026]。
- 这些优化不是免费的：量化可能损伤长尾能力，稀疏激活对显存与通信提出新要求，投机解码在高温采样下收益下降[^frontier-agenda-2026]。
- 因此常见做法是分场景配置：延迟敏感的在线服务与吞吐优先的离线批处理，用不同的量化方案与批大小[^frontier-agenda-2026]。

## 三条主流路线

- **GPTQ**：逐层做，把量化误差用二阶信息（近似的 Hessian）补偿到尚未量化的权重上，可理解为对早期逐层量化方法的规模化工程版本。需要校准集，对校准数据分布敏感；4bit weight-only 下效果稳定、工具链成熟，是早期最普及的方案[^infer-quant]。
- **AWQ**：出发点是每层只有少量「显著」通道对输出影响大，而这些通道可由激活幅值识别；不做反向传播，而是按激活统计给显著通道乘一个逐通道缩放，把量化难度转移出去再量化。工程上快、稳、对校准集不那么敏感，是很多推理框架的默认 4bit 选项[^infer-quant]。
- **GGUF**：不是算法，而是 llama.cpp 生态的文件格式与工具链，里面打包了多种量化类型（如 Q4_K_M、Q5_K_M，K 表示分组量化）。优势是 CPU、Apple Silicon、混合卸载都能跑，模型分发方便；劣势是在 GPU 上的极限性能不如专用 kernel[^infer-quant]。
- **FP8**：E4M3 与 E5M2 两种格式，新代 NVIDIA 加速卡有原生支持，缩放因子可按张量或按通道动态计算。通常比 INT4 的精度损失小得多，部署几乎不需要精巧的校准技巧，因此在有 FP8 硬件的数据中心里往往是首选；代价是显存只降到一半，且老硬件不支持[^infer-quant]。

| 方案 | 典型比特 | 是否需要校准 | 适合场景 |
| --- | --- | --- | --- |
| GPTQ | W4A16 | 需要，且敏感 | 单卡部署大模型 |
| AWQ | W4A16 | 需要，较鲁棒 | 通用 4bit 默认项 |
| FP8 | W8A8 | 少量校准 | 新卡数据中心 |
| GGUF | 多种 | 视类型而定 | CPU / 端侧 / 分发 |

以上对照表出自原文[^infer-quant]。

## 常见误区

- 「4bit 无损」是营销话术：任何有损压缩都有代价，只是多数任务上察觉不到[^infer-quant]。
- 只看困惑度（perplexity）是常见错误，它掩盖了任务级能力的退化[^infer-quant]。
- 2bit 权重与 2bit KV 目前仍属特定场景，不建议作为默认[^infer-quant]。

# 排查入口

选型与验证的顺序建议：先试 W4A16（显存收益最大、改动最小、精度风险可评估），精度不够再上 FP8 或 W8A8；W8A8 需要激活量化，常用做法是把激活的离群值迁移到权重一侧，使 8bit 激活可行[^infer-quant]。校准集要覆盖真实流量（语言、长度、领域，是否含大量代码或表格），用英文通用语料校准出的缩放因子去服务中文长文，误差会明显变大[^infer-quant]。还要确认 kernel 支持，压测同时看吞吐与首 token 延迟（Time To First Token, TTFT）、每 token 输出时间（Time Per Output Token, TPOT），不要只看「显存省了多少」[^infer-quant]。上线前用影子流量对比、保留高精度权重的一键切回，并对逐层敏感度做分析——少数敏感层保持高精度，往往能换回大部分质量损失[^infer-quant]。

按场景而非统一配置：延迟敏感的在线服务与吞吐优先的离线批处理应各用一套量化方案与批大小，并把「单位任务成本是否在下降、失败模式是否在收敛」作为跟踪信号，而不是只看榜单分数[^frontier-agenda-2026]。

端侧选型先确认场景是否真的需要端侧：如果只是为省成本，云端小模型加缓存往往更简单。确定要做后，按「设备内存预算、模型规模、量化方案、实测」的顺序倒推，并把首字延迟、稳定吞吐、峰值内存、发热后的降频表现作为验收指标，而不是只看一次跑分[^frontier-on-device]。端侧量化还要看算子覆盖：某个注意力变体或激活函数在专用单元上没有高效实现，就会退回 CPU，性能骤降；选型时最该看的是「你的模型在你的设备上、你的输入长度下」的实测吞吐与首字延迟[^frontier-on-device]。

- 精度怎么评：分层评估（任务指标、长尾能力、指令跟随与格式遵守、长上下文表现）与配对比较方法见 [量化精度评估](../concept/quantization-precision-evaluation.md)。
- 部署前逐项核对：见 [量化部署检查清单](../procedure/quantization-deployment-checklist.md)。
- 长上下文下 KV 量化影响最大，见 [KV cache 压缩](../concept/kv-cache-compression.md)。
- 端侧三层压缩配方与推进顺序见 [端侧模型压缩配方](../concept/on-device-model-compression-recipe.md)。
- 端侧内存、带宽、功耗与算子覆盖约束见 [端侧推理约束](../concept/on-device-inference-constraints.md)。
- 量化在效率主线中的位置与分场景配置，见 [2026 前沿方向总览](../overview/frontier-research-agenda-2026.md)。
- 本页内容的原始出处之一：[推理量化资料摘要](../source/inference-quantization.md)；效率与低精度推理的背景：[前沿研究方向 2026（资料摘要）](../source/frontier-research-agenda-2026.md)。

[^infer-quant]: 34-infer-quantization.md —— 量化：GPTQ、AWQ、FP8 与 INT4 的精度权衡（含「PTQ 与 QAT」「三条主流路线」「精度评估」「实践建议」「常见误区」各节）
[^frontier-on-device]: 75-frontier-on-device.md —— 端侧与边缘推理（含「硬约束：内存、功耗、散热、无网络」「小模型、量化与蒸馏的组合」「异构硬件与框架支持」「实践建议」各节）
[^frontier-agenda-2026]: 79-frontier-research-agenda.md —— 2026 年前沿方向速览「效率：稀疏化、低精度与推理系统」一节（量化压到 8 位甚至 4 位、优化不免费、分场景配置）
