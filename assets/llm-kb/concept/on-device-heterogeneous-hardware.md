---
type: Concept
title: 端侧异构硬件与算子覆盖
description: 端侧算力来自 CPU、GPU、NPU、DSP 等，通用性、并行度、能效与算子支持各不相同；工程现实是算子覆盖不足会退回 CPU 导致性能骤降，常见做法是图级优化加算子融合加按设备能力分派子图，选型看自有模型与输入长度下的实测吞吐与首字延迟而非跑分峰值。
tags:
  - 端侧推理
  - 异构硬件
  - 算子覆盖
  - NPU
  - 推理引擎
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:13:13+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:25+08:00
x-wiki-brain-content-hash: sha256:60c68655134e0b34a6b9c888608298d622c879704c4872c66f5cd23de6450e81
sources:
  - id: frontier-on-device
    resource: /raw/75-frontier-on-device.md
    title: 75-frontier-on-device.md
---

# 端侧异构硬件与算子覆盖

## 现象

端侧算力来自 CPU、GPU、神经网络处理器（Neural Processing Unit, NPU）以及数字信号处理器（Digital Signal Processor, DSP）等，特点各不相同：CPU 通用但慢，GPU 适合并行但功耗高，NPU 能效好但对算子支持有限[^frontier-on-device]。

由此产生的典型现象是：模型在纸面上能跑在专用单元上，实测却明显变慢。原因是某个注意力变体或激活函数在专用单元上没有高效实现，就会退回 CPU，性能骤降[^frontier-on-device]。这类回退往往只发生在模型的少数几个算子上，却足以把整段推理拖回 CPU 的速度水平。

## 可能原因

- **算子覆盖不足**：专用单元只对有限的算子集合有高效实现，模型里出现新的注意力变体或激活函数时，缺少对应的高效实现，只能走 CPU 回退路径[^frontier-on-device]。相关变体见 [注意力变体](../concept/attention-variants.md)。
- **缺少图级优化与后端分派**：没有把模型转成中间表示并做常量折叠、算子融合、布局转换，也没有按设备能力分派子图，算子只能零散地落在默认后端上[^frontier-on-device]。
- **框架与芯片的贴合度差异**：框架层面，一类方案主打 CPU 与 GPU 混合执行和低比特量化，一类主打跨平台编译与统一部署，各家移动端推理引擎则更贴近自家芯片[^frontier-on-device]。用跨平台方案跑非原生芯片时，算子覆盖往往更差。
- **按跑分峰值选型**：峰值算力不代表目标模型在目标设备上的实际表现，选型时最该看的不是跑分峰值，而是「你的模型在你的设备上、你的输入长度下」的实测吞吐与首字延迟[^frontier-on-device]。
- **可持续算力被忽略**：持续推理会让设备降频，标称算力无法长期维持，实际体验取决于可持续算力[^frontier-on-device]。硬件能力与散热、功耗的耦合见 [端侧推理的约束](../concept/on-device-inference-constraints.md)。

## 排查入口

1. **确认算子回退**：逐算子核对模型中的注意力变体、激活函数等是否在目标专用单元上有高效实现，定位退回 CPU 的那几个算子[^frontier-on-device]。
2. **补齐图级优化**：把模型转成中间表示，做常量折叠、算子融合、布局转换，减少落到专用单元之外的零散算子[^frontier-on-device]。
3. **按设备能力分派子图**：把能高效执行的子图交给 NPU/DSP，其余部分显式分派给 CPU 或 GPU，而不是让运行时被动回退[^frontier-on-device]。
4. **按实测验收**：在目标设备、目标输入长度下测吞吐与首字延迟，并观察发热降频后的表现，而不是只看一次跑分[^frontier-on-device]。
5. **横向比较引擎方案**：结合 CPU/GPU 混合执行、低比特量化、跨平台编译等不同侧重做取舍，参见 [推理服务引擎的取舍](../concept/inference-serving-engine-tradeoffs.md) 与 [推理硬件选型](../concept/hardware-selection-for-inference.md)。

[^frontier-on-device]: 75-frontier-on-device.md，「异构硬件与框架支持」「硬约束：内存、功耗、散热、无网络」「实践建议」三节。
