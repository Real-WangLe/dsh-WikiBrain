---
type: Procedure
title: 量化部署检查清单：路线选择、校准、压测与回退
description: 从 W4A16 起步，按精度需求升级到 FP8/W8A8，并覆盖校准集、kernel 支持、TTFT/TPOT 压测与回退路径的检查清单。
tags:
  - 量化
  - 推理部署
  - 压测
  - 回退
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:59:01+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:38+08:00
x-wiki-brain-content-hash: sha256:7fd5ecc92d7dcda8e533593a9a5bef6deb61370f0d08a5c44b87b7f0500edcbd
sources:
  - id: infer-quant
    resource: /raw/34-infer-quantization.md
    title: 34-infer-quantization.md
---

# 量化部署检查清单：路线选择、校准、压测与回退

# 适用条件

- 目标是在同样的卡上放更大的模型、更多的 KV 或更大的批，而不是单纯追求低比特矩阵乘的算力收益——后者要硬件原生支持低比特指令才兑现[^infer-quant]。
- 单卡部署大模型、显存与带宽是主要约束时，4bit 权重量化几乎已是默认选项[^infer-quant]。
- 需要判断走 weight-only（W4A16）还是权重+激活（W8A8/FP8）路线时使用本清单；量化原理与各算法差异见 [模型量化](../concept/model-quantization.md)[^infer-quant]。

# 步骤

1. 先确认硬件能力与当前瓶颈：是否有原生低比特指令、是否支持 FP8（E4M3 与 E5M2 两种格式需新代 NVIDIA 加速卡原生支持），以及瓶颈在带宽还是算力[^infer-quant]。
2. 默认从 W4A16 起步：显存收益最大、改动最小、精度风险可评估。可选 GPTQ（需要校准集，对校准数据分布敏感，4bit weight-only 下效果稳定、工具链成熟）或 AWQ（按激活统计给显著通道乘逐通道缩放，工程上快、稳、对校准集不那么敏感，是很多推理框架的默认 4bit 选项）[^infer-quant]。
3. 精度不够再升级到 FP8 或 W8A8。FP8 通常比 INT4 的精度损失小得多、部署几乎不需要精巧的校准技巧，代价是显存只降到一半且老硬件不支持；W8A8 需要激活量化，常用做法是把激活的离群值迁移到权重一侧，使 8bit 激活可行[^infer-quant]。
4. 准备校准集并核对覆盖面：语言、长度、领域，是否含大量代码或表格。用英文通用语料校准出的缩放因子去服务中文长文，误差会明显变大[^infer-quant]。
5. 做分层精度评估，不要只看困惑度：任务指标（代码执行通过率、数学最终答案、结构化抽取字段准确率）、长尾能力（低频语言、罕见实体、生僻 token）、指令跟随与格式遵守、长上下文表现；方法上用同一批 prompt 在 fp16 与量化版上做配对比较，看分差分布而不是平均值。评估口径详见 [量化精度评估](../concept/quantization-precision-evaluation.md)[^infer-quant]。
6. 确认 kernel 支持与目标 batch 形态：weight-only 4bit 在 batch 小、带宽受限时收益明显；batch 大、算力受限时，反量化开销可能抵消收益[^infer-quant]。
7. 压测同时看吞吐、首 token 延迟（TTFT）与每 token 输出时间（TPOT），不要只看「显存省了多少」[^infer-quant]。
8. 长上下文场景单独评估 KV 量化：KV 量化与权重解耦、单独调参，且长上下文下的表现受 KV 量化影响最大，见 [KV cache 压缩](../concept/kv-cache-compression.md)[^infer-quant]。
9. 上线前保留回退路径：用影子流量对比量化版本与高精度版本，保留高精度权重的一键切回，并对逐层敏感度做分析——少数敏感层保持高精度，往往能换回大部分质量损失[^infer-quant]。
10. 把结论与实测数据回填到资料摘要 [量化：GPTQ、AWQ、FP8 与 INT4 的精度权衡](../source/inference-quantization.md)，便于后续复用[^infer-quant]。

# 注意

- 「4bit 无损」是营销话术：任何有损压缩都有代价，只是多数任务上察觉不到[^infer-quant]。
- 「量化后一定更快」不成立：取决于硬件是否有对应的低比特指令，以及当前瓶颈在带宽还是算力。小 batch 的 decode 场景 4bit 几乎稳赚；大 batch 的 prefill 场景收益可能为零甚至为负[^infer-quant]。
- 困惑度对中小幅度的质量退化不敏感：4bit 模型困惑度涨一两个百分点时，代码通过率可能已经掉了好几个点[^infer-quant]。
- 量化误差通常先伤长尾：绝大多数样本几乎无损，少数难例明显变差，均值会把这件事抹平[^infer-quant]。
- 2bit 权重与 2bit KV 目前仍属特定场景，不建议作为默认[^infer-quant]。
- GGUF 不是算法而是 llama.cpp 生态的文件格式与工具链（含 Q4_K_M、Q5_K_M 等类型，K 表示分组量化），优势在 CPU、Apple Silicon 与混合卸载，GPU 上的极限性能不如专用 kernel[^infer-quant]。
- 原文未给出具体的精度下降阈值、压测通过标准与回退触发条件，落地时需按业务自行定义并记录[^infer-quant]。

[^infer-quant]: 34-infer-quantization.md（量化：GPTQ、AWQ、FP8 与 INT4 的精度权衡）
