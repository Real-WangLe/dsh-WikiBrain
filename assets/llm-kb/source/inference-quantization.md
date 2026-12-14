---
type: Source
title: 推理量化：GPTQ、AWQ、FP8 与 INT4（资料摘要）
description: 一份讲推理量化三条路线（GPTQ、AWQ、FP8/GGUF）与 W4A16/W8A8 记法、精度评估和实践建议的资料摘要。
tags:
  - 量化
  - 推理优化
  - GPTQ
  - AWQ
  - FP8
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:59:01+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:36+08:00
x-wiki-brain-content-hash: sha256:05424dd9f46eaaeef053aa2833308ea23aba00dc58c1d192db629eaf6ec1fa77
sources:
  - id: infer-quant
    resource: /raw/34-infer-quantization.md
    title: 34-infer-quantization.md
---

# 推理量化：GPTQ、AWQ、FP8 与 INT4（资料摘要）

# 资料信息

- 原文标题：量化：GPTQ、AWQ、FP8 与 INT4 的精度权衡
- 原始文件：`/raw/34-infer-quantization.md`
- 版本、作者、生效日期：原文未给出
- 体裁：概念综述，含一张「方案 / 典型比特 / 是否需要校准 / 适合场景」对比表与一份延伸阅读书目

# 覆盖范围

## 讲了什么

**动机**：量化用更少的比特表示权重或激活，把显存占用与带宽需求同时压下来；对推理来说主要意义不在算力（低比特矩阵乘的算力收益要硬件原生支持才兑现），而在「同样的卡能放更大的模型、更多的 KV、更大的批」，这也是 4bit 权重量化在单卡部署里几乎成了默认选项的原因[^infer-quant]。机制层面的展开见 [模型量化](../concept/model-quantization.md)。

**PTQ 与 QAT**：训练后量化（PTQ）在权重训练完成后用一小批校准数据统计范围、确定缩放因子，不需要反向传播，便宜、可流水线化，是当前主流；量化感知训练（QAT）在训练中插入伪量化节点，让模型适应量化误差，精度更好但要重训、成本高，多用于极低比特或端侧固定模型[^infer-quant]。

**记法**：按「权重比特 + 激活比特」记，W4A16 表示权重 4bit、激活仍为 16bit（weight-only），W8A8 表示两者都 8bit；另有一类只针对 KV cache 的量化，与权重解耦、单独调参[^infer-quant]，见 [KV cache 压缩](../concept/kv-cache-compression.md)。

**四条路线**（原文小节标题写作「三条主流路线」，正文实际列出 GPTQ、AWQ、GGUF、FP8 四项）：

- GPTQ：逐层做，用二阶信息（近似的 Hessian）把量化误差补偿到尚未量化的权重上；需要校准集、对校准数据分布敏感；4bit weight-only 下效果稳定、工具链成熟，是早期最普及的方案[^infer-quant]。
- AWQ：出发点是「每层只有少量显著通道对输出影响大，且可由激活幅值识别」，不做反向传播，而是按激活统计给显著通道乘一个逐通道缩放、把量化难度转移出去再量化；工程上快、稳、对校准集不那么敏感，是很多推理框架的默认 4bit 选项[^infer-quant]。
- GGUF：不是算法，而是 llama.cpp 生态的文件格式与工具链，里面打包了多种量化类型（如 Q4_K_M、Q5_K_M，K 表示分组量化）；优势是 CPU、Apple Silicon、混合卸载都能跑、模型分发方便，劣势是在 GPU 上的极限性能不如专用 kernel[^infer-quant]。
- FP8：E4M3 与 E5M2 两种格式，新代 NVIDIA 加速卡有原生支持，缩放因子可按张量或按通道动态计算；精度损失通常比 INT4 小得多、部署几乎不需要精巧的校准技巧，代价是显存只降到一半且老硬件不支持[^infer-quant]。

**对比表**（原文给出）：GPTQ 为 W4A16、需要校准且敏感，适合单卡部署大模型；AWQ 为 W4A16、需要校准但较鲁棒，是通用 4bit 默认项；FP8 为 W8A8、少量校准，适合新卡数据中心；GGUF 为多种比特、视类型而定，适合 CPU / 端侧 / 分发[^infer-quant]。

**精度评估**：只看困惑度（perplexity）是常见错误——4bit 模型困惑度涨一两个百分点时，代码通过率可能已经掉了好几个点；更靠谱的是分层评估任务指标（代码执行通过率、数学最终答案、结构化抽取字段准确率）、长尾能力、指令跟随与格式遵守、长上下文表现（KV 量化在这里影响最大），并用同一批 prompt 在 fp16 与量化版上做配对比较、看分差分布而不是平均值[^infer-quant]。方法细节见 [量化精度评估](../concept/quantization-precision-evaluation.md)。

**实践建议**：顺序上先试 W4A16（显存收益最大、改动最小、精度风险可评估），精度不够再上 FP8 或 W8A8；W8A8 需要激活量化，常用做法是把激活的离群值迁移到权重一侧；2bit 权重与 2bit KV 目前仍属特定场景，不建议作为默认；校准集要覆盖真实流量的语言、长度、领域（含代码或表格与否）；还要确认 kernel 支持——weight-only 4bit 在 batch 小、带宽受限时收益明显，batch 大、算力受限时反量化开销可能抵消收益；压测要同时看吞吐与首 token 延迟（TTFT）、每 token 输出时间（TPOT）；上线前用影子流量对比、保留高精度权重的一键切回，并对逐层敏感度做分析[^infer-quant]。落地清单见 [量化部署检查清单](../procedure/quantization-deployment-checklist.md)。

**常见误区**：「4bit 无损」是营销话术，任何有损压缩都有代价；「量化后一定更快」也不成立，取决于硬件是否有对应的低比特指令以及当前瓶颈在带宽还是算力——小 batch 的 decode 场景 4bit 几乎稳赚，大 batch 的 prefill 场景收益可能为零甚至为负[^infer-quant]。

## 没讲什么

- 除比特宽度（4bit / 8bit / 16bit / 2bit）外，没有给出任何精度阈值、误差上限或基准分数：原文未给出。
- 没有具体推理框架的命令行、配置项与版本号：原文未给出。
- 没有硬件型号清单与实测吞吐 / 延迟数据：原文未给出。
- 延伸阅读只列了 GPTQ、AWQ、SmoothQuant、LLM.int8()、GGUF（llama.cpp）五条书目，未展开内容[^infer-quant]。

[^infer-quant]: 34-infer-quantization.md（《量化：GPTQ、AWQ、FP8 与 INT4 的精度权衡》，小节：开篇、PTQ 与 QAT、三条主流路线、精度评估、实践建议、常见误区、延伸阅读）
