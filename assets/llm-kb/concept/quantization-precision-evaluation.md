---
type: Concept
title: 量化精度评估：困惑度之外的分层比较
description: 量化后不能只看困惑度，需按任务指标、长尾能力、指令跟随与长上下文分层评估，并用配对比较看分差分布。
tags:
  - 量化
  - 精度评估
  - 推理优化
  - PTQ
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:59:01+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:44+08:00
x-wiki-brain-content-hash: sha256:26ef3501652c38b9b2739003f583c720bdf61dbe8d1ae12c9b0902b4d7992253
sources:
  - id: infer-quant
    resource: /raw/34-infer-quantization.md
    title: 34-infer-quantization.md
---

# 量化精度评估：困惑度之外的分层比较

## 现象

- 困惑度对中小幅度的质量退化不敏感：4bit 模型困惑度只涨一两个百分点时，代码通过率可能已经掉了好几个点[^infer-quant]。
- 退化在均值上被抹平：绝大多数样本几乎无损，少数难例明显变差，只看平均值看不出问题[^infer-quant]。
- 长上下文场景退化更突出，KV cache 量化在这里影响最大[^infer-quant]。
- 同一份量化权重在不同任务上的表现不一致：任务指标、长尾能力、指令跟随与格式遵守的损失并不同步[^infer-quant]。

## 可能原因

- **指标选错**：困惑度是单一标量，无法反映代码执行通过率、数学最终答案、结构化抽取字段准确率这类任务指标[^infer-quant]。
- **误差先伤长尾**：量化误差通常优先影响低频语言、罕见实体、生僻 token，这些样本在总体均值里占比很小[^infer-quant]。
- **校准集与真实流量不匹配**：校准集需覆盖语言、长度、领域，以及是否含大量代码或表格；用英文通用语料校准出的缩放因子去服务中文长文，误差会明显变大[^infer-quant]。
- **方案本身的敏感度差异**：GPTQ 需要校准集且对校准数据分布敏感；AWQ 按激活统计给显著通道做逐通道缩放，工程上快、稳、对校准集不那么敏感；FP8（E4M3 / E5M2）通常比 INT4 的精度损失小得多，部署几乎不需要精巧的校准技巧[^infer-quant]。
- **只测显存不测延迟**：压测若只看「显存省了多少」，会漏掉反量化开销；weight-only 4bit 在 batch 小、带宽受限时收益明显，batch 大、算力受限时反量化开销可能抵消收益[^infer-quant]。

## 排查入口

1. **分层评估**，四个层面分别取指标[^infer-quant]：
   - 任务指标：代码执行通过率、数学最终答案、结构化抽取的字段准确率；
   - 长尾能力：低频语言、罕见实体、生僻 token；
   - 指令跟随与格式遵守；
   - 长上下文下的表现（KV 量化在此影响最大，参见 [KV cache 压缩](../concept/kv-cache-compression.md)）。
2. **配对比较**：用同一批 prompt 在 fp16 与量化版上各跑一遍，看分差分布而不是平均值；分差分布的判定阈值原文未给出[^infer-quant]。
3. **核对校准集**：确认语言、长度、领域覆盖与真实流量一致，特别是代码与表格占比[^infer-quant]。
4. **压测同时看三项**：吞吐、首 token 延迟（Time To First Token, TTFT）、每 token 输出时间（Time Per Output Token, TPOT）[^infer-quant]。
5. **保留回退路径**：上线前用影子流量对比，保留高精度权重的一键切回；对逐层敏感度做分析，少数敏感层保持高精度往往能换回大部分质量损失[^infer-quant]。
6. **按顺序选方案**：先试 W4A16（显存收益最大、改动最小、精度风险可评估），精度不够再上 FP8 或 W8A8；2bit 权重与 2bit KV 目前仍属特定场景，不建议作为默认[^infer-quant]。

两个常见误区需要先排除：「4bit 无损」是营销话术，任何有损压缩都有代价；「量化后一定更快」也不成立，取决于硬件是否有对应的低比特指令、当前瓶颈在带宽还是算力[^infer-quant]。

相关页面：量化方案与比特记法的整体背景见 [量化：GPTQ、AWQ、FP8 与 INT4 的精度权衡](../source/inference-quantization.md) 与 [模型量化](../concept/model-quantization.md)；上线前的逐项核对见 [量化部署检查清单](../procedure/quantization-deployment-checklist.md)。

[^infer-quant]: 34-infer-quantization.md，《量化：GPTQ、AWQ、FP8 与 INT4 的精度权衡》「精度评估」「实践建议」「常见误区」各节。
