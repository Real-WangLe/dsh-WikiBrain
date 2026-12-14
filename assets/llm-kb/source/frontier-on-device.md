---
type: Source
title: 端侧与边缘推理：硬约束、压缩配方与能力边界（资料摘要）
description: 一份讲端侧推理的资料：内存/带宽/功耗散热/无网络四类硬约束、小模型加量化加蒸馏的三层压缩与推进顺序、异构硬件与算子覆盖问题，以及隐私优势、能力边界与混合上云模式和实践建议。
tags:
  - 端侧推理
  - 边缘计算
  - 模型压缩
  - 量化
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:13:13+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:26+08:00
x-wiki-brain-content-hash: sha256:2785340661998cb649fcebef221dd5d12f2ab8c21b5deaf1c4bf7ca1ccdff81f
sources:
  - id: frontier-on-device
    resource: /raw/75-frontier-on-device.md
    title: 75-frontier-on-device.md
---

# 端侧与边缘推理：硬约束、压缩配方与能力边界（资料摘要）

## 资料信息

- 原始文件：`/raw/75-frontier-on-device.md`[^frontier-on-device]
- 主题：把模型直接跑在手机、笔记本、车机、嵌入式设备或企业本地服务器上，而不是调用云端接口[^frontier-on-device]
- 版本、作者、生效日期：原文未给出
- 资料性质：面向工程选型与落地的综述性说明，含延伸阅读书目（GPTQ、AWQ、LLM.int8()、QLoRA、llama.cpp 与 MLC-LLM 官方文档）[^frontier-on-device]

## 覆盖范围

**讲了什么**

1. 端侧推理的三类驱动力：隐私（数据不出设备）、可用性（无网络或弱网环境）、成本与延迟（省掉往返与按量计费）[^frontier-on-device]。
2. 四类硬约束——内存、带宽、功耗与散热、无网络；其中内存由模型权重、键值缓存、运行时开销三者叠加，键值缓存随上下文长度线性增长，长对话是端侧最容易内存不足的地方；解码阶段多为访存受限，实际速度常由内存带宽而非峰值算力决定[^frontier-on-device]。详见 [端侧推理的硬约束](../concept/on-device-inference-constraints.md)。
3. 三层压缩配方：选小模型（从「峰值内存减去键值缓存余量」倒推参数量）、量化（训练后量化最常用，4 比特权重配较高精度激活是常见折中；压到 2 至 3 比特时精度损失明显，需要量化感知训练或对敏感层保留高精度）、蒸馏（用大模型产出数据或分布训小模型）[^frontier-on-device]。三者不是简单叠加，建议按「先蒸馏定型、再量化压缩、最后在目标设备上端到端评测」的顺序推进[^frontier-on-device]。详见 [端侧模型压缩配方](../concept/on-device-model-compression-recipe.md)，其中量化与蒸馏两个单项分别见 [模型量化](../concept/model-quantization.md) 与 [知识蒸馏](../concept/knowledge-distillation.md)。
4. 异构硬件与框架支持：算力来自 CPU、GPU、NPU、DSP，CPU 通用但慢、GPU 适合并行但功耗高、NPU 能效好但对算子支持有限；工程现实问题是算子覆盖，某个注意力变体或激活函数在专用单元上没有高效实现就会退回 CPU、性能骤降；常见做法是图级优化加算子融合加后端选择[^frontier-on-device]。详见 [端侧异构硬件与算子覆盖](../concept/on-device-heterogeneous-hardware.md)。
5. 隐私优势与能力边界：隐私是端侧最硬的卖点，但端侧并不自动等于安全，本地日志、模型文件、缓存都可能泄漏，仍需数据最小化与访问控制；能力边界包括上下文长度受内存限制、知识截止与更新困难、复杂推理与工具编排弱于大模型、多模态成本更高[^frontier-on-device]。常见架构是「端侧小模型负责意图理解与常规问答，复杂请求上云」的混合模式，见 [端云混合推理](../concept/edge-cloud-hybrid-inference.md)。
6. 实践建议：先确认场景是否真的需要端侧（若只是为省成本，云端小模型加缓存往往更简单）；确定要做后按「设备内存预算、模型规模、量化方案、实测」的顺序倒推，验收指标取首字延迟、稳定吞吐、峰值内存、发热后的降频表现，而不是只看一次跑分[^frontier-on-device]。可操作化的版本见 [端侧部署检查清单](../procedure/on-device-deployment-checklist.md)。

**没讲什么**

- 没有给出任何具体设备的内存容量、带宽数值、功耗或温度阈值，也没有给出可复现的跑分数据[^frontier-on-device]。
- 没有给出量化感知训练、蒸馏数据构造的具体算法步骤与超参[^frontier-on-device]。
- 没有给出各推理框架的版本号、算子覆盖清单或选型对比表，只做了类别层面的描述[^frontier-on-device]。
- 没有涉及端侧训练、联邦学习等相邻主题[^frontier-on-device]。

[^frontier-on-device]: 75-frontier-on-device.md（端侧与边缘推理）
