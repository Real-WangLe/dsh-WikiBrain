---
type: Concept
title: 端侧推理的硬约束：内存、带宽、功耗散热与无网络
description: 端侧推理的四类硬约束：权重加键值缓存加运行时开销的内存叠加、解码阶段受内存带宽而非峰值算力限制、持续推理降频导致标称算力不可长期维持，以及无网络环境下必须自带全部能力因而对幻觉容忍度更低。
tags:
  - 端侧推理
  - 内存带宽
  - 功耗散热
  - 量化
  - 硬件选型
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:13:13+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:29+08:00
x-wiki-brain-content-hash: sha256:b7f9a425882ce1078c967f77cd58c4aeda445f95596914b5555d45d914358188
sources:
  - id: frontier-on-device
    resource: /raw/75-frontier-on-device.md
    title: 75-frontier-on-device.md
---

# 端侧推理的硬约束：内存、带宽、功耗散热与无网络

端侧推理指把模型直接跑在手机、笔记本、车机、嵌入式设备或企业本地服务器上，而不是调用云端接口；其驱动力是隐私、可用性与成本延迟，而约束同样明确：内存带宽、功耗与散热、算力碎片化，决定了端侧不可能简单照搬云端的大模型方案[^frontier-on-device]。

# 现象

- 长对话是端侧最容易内存不足的地方：内存占用由模型权重、键值缓存、运行时开销三者叠加而成，其中键值缓存随上下文长度线性增长[^frontier-on-device]。
- 量化对小模型的提速效果明显，说明瓶颈不在峰值算力：解码阶段多为访存受限，实际速度常由内存带宽决定[^frontier-on-device]。
- 手机在持续推理时降频，标称算力无法长期维持，用户实际体验取决于可持续算力而非跑分峰值[^frontier-on-device]。
- 无网络或弱网环境下模型必须自带全部能力，无法依赖检索或云端校验，因此对幻觉的容忍度更低[^frontier-on-device]。
- 某些注意力变体或激活函数在专用单元上没有高效实现时会退回 CPU，性能骤降，表现为同一模型在不同设备上吞吐差异极大[^frontier-on-device]。

# 可能原因

- **内存叠加**：权重常被量化到 4 比特甚至更低以压缩体积；键值缓存随上下文长度线性增长；再加上运行时开销，三者共同挤压设备内存预算[^frontier-on-device]。键值缓存的增长规律见 [键值缓存（KV Cache）](../concept/kv-cache.md)。
- **带宽受限**：解码阶段以访存为主，速度由内存带宽而非峰值算力决定，这也是低比特量化能显著提速的原因[^frontier-on-device]。量化手段本身见 [模型量化](../concept/model-quantization.md)。
- **功耗与散热**：持续推理触发降频，标称算力不可长期维持，验收应看发热后的降频表现[^frontier-on-device]。
- **无网络**：缺少检索与云端校验这两道外部兜底，模型的知识截止与更新困难问题被放大，端侧模型很难像云端那样快速迭代[^frontier-on-device]。
- **算力碎片化与算子覆盖**：端侧算力来自 CPU、GPU、NPU、DSP，CPU 通用但慢、GPU 适合并行但功耗高、NPU 能效好但对算子支持有限；算子覆盖不足就会退回 CPU[^frontier-on-device]。
- **压缩手段相互放大**：量化会放大蒸馏时学到的错误模式；蒸馏数据若与端侧真实任务分布不符，小模型会在关键场景掉点[^frontier-on-device]。

# 排查入口

1. 先确认场景是否真的需要端侧：如果只是为省成本，云端小模型加缓存往往更简单[^frontier-on-device]。
2. 按「设备内存预算、模型规模、量化方案、实测」的顺序倒推，模型规模通常从「峰值内存减去键值缓存余量」倒推[^frontier-on-device]。
3. 压缩按「先蒸馏定型、再量化压缩、最后在目标设备上端到端评测」的顺序推进，三者不是简单叠加[^frontier-on-device]。
4. 验收指标取首字延迟、稳定吞吐、峰值内存、发热后的降频表现，而不是只看一次跑分；选型时最该看的是「你的模型在你的设备上、你的输入长度下」的实测吞吐与首字延迟[^frontier-on-device]。
5. 设备与算力单元的匹配方法见 [推理硬件选型](../concept/hardware-selection-for-inference.md)；当端侧能力边界（上下文长度、知识更新、复杂推理与工具编排）不够时，常见架构是端侧小模型负责意图理解与常规问答、复杂请求上云，见 [端侧与云端混合推理](../concept/edge-cloud-hybrid-inference.md)[^frontier-on-device]。

[^frontier-on-device]: 75-frontier-on-device.md，「硬约束：内存、功耗、散热、无网络」「小模型、量化与蒸馏的组合」「异构硬件与框架支持」「隐私优势与能力边界」「实践建议」各节。
