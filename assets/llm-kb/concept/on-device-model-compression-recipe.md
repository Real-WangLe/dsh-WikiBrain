---
type: Concept
title: 端侧压缩配方：小模型、量化与蒸馏的组合
description: 端侧落地的三层压缩：按峰值内存减键值缓存余量倒推选小模型、训练后量化到 4 比特权重配较高精度激活（压到 2 至 3 比特损失明显）、用大模型数据或分布蒸馏把能力压进小容量；三者不简单叠加，建议先蒸馏定型再量化压缩最后在目标设备端到端评测。
tags:
  - 端侧推理
  - 模型压缩
  - 量化
  - 蒸馏
  - 内存预算
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:13:13+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:30+08:00
x-wiki-brain-content-hash: sha256:d671d8e9f9529b6e2eb9e807dacf0f179e149c62936b8f9b0eac23359bba9c52
sources:
  - id: frontier-on-device
    resource: /raw/75-frontier-on-device.md
    title: 75-frontier-on-device.md
---

# 端侧压缩配方：小模型、量化与蒸馏的组合

## 现象

端侧推理把模型直接跑在手机、笔记本、车机、嵌入式设备或企业本地服务器上，而不是调用云端接口；驱动力是隐私（数据不出设备）、可用性（无网络或弱网）与成本延迟（省掉往返与按量计费）[^frontier-on-device]。代价是约束同样明确：内存带宽、功耗与散热、算力碎片化，决定了端侧不可能简单照搬云端的大模型方案[^frontier-on-device]。

内存是最先撞上的墙：模型权重、键值缓存、运行时开销三者叠加，权重常被量化到 4 比特甚至更低，而键值缓存随上下文长度线性增长，长对话是端侧最容易内存不足的地方[^frontier-on-device]。解码阶段多为访存受限，实际速度常由内存带宽而非峰值算力决定，这也解释了为什么量化对小模型提速明显[^frontier-on-device]。此外持续推理会让手机降频，标称算力无法长期维持，实际体验取决于可持续算力[^frontier-on-device]。

## 可能原因

端侧落地的常见配方是三层压缩，三者针对的瓶颈不同[^frontier-on-device]：

1. **选小模型**：参数量与目标设备的内存预算匹配，通常从「峰值内存减去键值缓存余量」倒推[^frontier-on-device]。
2. **量化**：训练后量化最常用，4 比特权重配较高精度激活是常见折中；压到 2 至 3 比特时精度损失明显，需要量化感知训练或对敏感层保留高精度[^frontier-on-device]。
3. **蒸馏**：用大模型产出数据或分布来训小模型，把能力压进更小的容量，而不只是压体积[^frontier-on-device]。

三者不是简单叠加：量化会放大蒸馏时学到的错误模式；蒸馏数据若与端侧真实任务分布不符，小模型会在关键场景掉点[^frontier-on-device]。因此顺序本身是配方的一部分——建议按「先蒸馏定型、再量化压缩、最后在目标设备上端到端评测」推进[^frontier-on-device]。

压缩之外还有一层工程约束：端侧算力来自 CPU、GPU、NPU、DSP 等，CPU 通用但慢，GPU 适合并行但功耗高，NPU 能效好但对算子支持有限；某个注意力变体或激活函数在专用单元上没有高效实现就会退回 CPU，性能骤降[^frontier-on-device]。常见做法是图级优化加算子融合加后端选择，把模型转成中间表示，做常量折叠、算子融合、布局转换，再按设备能力分派子图[^frontier-on-device]。

## 排查入口

- 先确认场景是否真的需要端侧：如果只是为省成本，云端小模型加缓存往往更简单[^frontier-on-device]。
- 确定要做后，按「设备内存预算、模型规模、量化方案、实测」的顺序倒推[^frontier-on-device]。
- 验收指标取首字延迟、稳定吞吐、峰值内存、发热后的降频表现，而不是只看一次跑分；选型时最该看的也不是跑分峰值，而是「你的模型在你的设备上、你的输入长度下」的实测吞吐与首字延迟[^frontier-on-device]。
- 能力边界要正视：上下文长度受内存限制，长文档通常要配合分块与检索；知识截止与更新困难；复杂推理与工具编排弱于大模型，常见架构是「端侧小模型负责意图理解与常规问答，复杂请求上云」的混合模式；多模态在端侧成本更高，图像编码器的内存占用常被低估[^frontier-on-device]。
- 隐私是端侧最硬的卖点，但端侧并不自动等于安全——本地日志、模型文件、缓存都可能泄漏，仍需做数据最小化与访问控制[^frontier-on-device]。

相关页面：[模型量化](../concept/model-quantization.md)、[知识蒸馏](../concept/knowledge-distillation.md)、[量化精度评测](../concept/quantization-precision-evaluation.md)、[端侧推理约束](../concept/on-device-inference-constraints.md)、[端侧部署检查清单](../procedure/on-device-deployment-checklist.md)。

[^frontier-on-device]: 75-frontier-on-device.md，《端侧与边缘推理》——「硬约束：内存、功耗、散热、无网络」「小模型、量化与蒸馏的组合」「异构硬件与框架支持」「隐私优势与能力边界」「实践建议」各节。
