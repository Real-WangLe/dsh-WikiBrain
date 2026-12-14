---
type: Concept
title: 端侧隐私优势与能力边界：端云混合模式
description: 端侧最硬的卖点是输入不出设备，但本地日志、模型文件与缓存仍可能泄漏，端侧不自动等于安全；能力边界包括上下文受内存限制需配合分块与检索、知识截止与更新困难、复杂推理与工具编排弱于大模型，常见架构是端侧小模型负责意图理解与常规问答、复杂请求上云。
tags:
  - 端侧推理
  - 隐私
  - 端云混合
  - 能力边界
  - 量化
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:13:13+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:55:40+08:00
x-wiki-brain-content-hash: sha256:df4a553547b3822f5136cfd6af7f69fd59e797d65b5dd8cd18ac8fb2aece8833
sources:
  - id: frontier-on-device
    resource: /raw/75-frontier-on-device.md
    title: 75-frontier-on-device.md
---

# 端侧隐私优势与能力边界：端云混合模式

## 现象

- 隐私是端侧最硬的卖点：输入不出设备，天然满足敏感数据本地化要求[^frontier-on-device]。
- 但端侧并不自动等于安全——本地日志、模型文件、缓存都可能泄漏，仍需做数据最小化与访问控制[^frontier-on-device]。
- 上下文长度受内存限制，长文档处理通常要配合分块与检索；知识截止与更新困难，端侧模型很难像云端那样快速迭代[^frontier-on-device]。
- 复杂推理与工具编排能力弱于大模型，常见架构是「端侧小模型负责意图理解与常规问答，复杂请求上云」的混合模式[^frontier-on-device]。
- 多模态在端侧成本更高，图像编码器的内存占用常被低估[^frontier-on-device]。

## 可能原因

- 内存三重叠加：模型权重、键值缓存、运行时开销；键值缓存随上下文长度线性增长，长对话是端侧最容易内存不足的地方[^frontier-on-device]。
- 访存受限：解码阶段实际速度常由内存带宽而非峰值算力决定，这也是量化对小模型提速明显的原因[^frontier-on-device]。
- 功耗与散热：持续推理会让手机降频，标称算力无法长期维持，实际体验取决于可持续算力[^frontier-on-device]。
- 无网络场景下模型必须自带全部能力，无法依赖检索或云端校验，因此对幻觉的容忍度更低[^frontier-on-device]。
- 算子覆盖不足：某个注意力变体或激活函数在专用单元上没有高效实现，就会退回 CPU，性能骤降[^frontier-on-device]。
- 压缩本身带来精度代价：4 比特权重配较高精度激活是常见折中，压到 2 至 3 比特时精度损失明显，需要量化感知训练或对敏感层保留高精度[^frontier-on-device]。

## 排查入口

1. 先确认场景是否真的需要端侧：如果只是为省成本，云端小模型加缓存往往更简单[^frontier-on-device]。
2. 确定要做后，按「设备内存预算、模型规模、量化方案、实测」的顺序倒推[^frontier-on-device]。
3. 压缩按「先蒸馏定型、再量化压缩、最后在目标设备上端到端评测」推进；量化会放大蒸馏时学到的错误模式，蒸馏数据与端侧真实任务分布不符会在关键场景掉点[^frontier-on-device]。
4. 验收指标取首字延迟、稳定吞吐、峰值内存、发热后的降频表现，而不是只看一次跑分[^frontier-on-device]。
5. 隐私侧另做一轮检查：本地日志、模型文件与缓存的访问控制与数据最小化，不能只靠「跑在端上」这一条[^frontier-on-device]。

相关页面：

- [端侧推理的硬约束](../concept/on-device-inference-constraints.md)
- [RAG 与长上下文、微调的取舍](../concept/rag-vs-long-context-and-fine-tuning.md)
- [Agent 权限与沙箱](../concept/agent-permissions-and-sandbox.md)
- [开放权重与闭源 API 的取舍](../concept/open-weights-vs-closed-api.md)
- [多模态 token 预算](../concept/multimodal-token-budget.md)

[^frontier-on-device]: 75-frontier-on-device.md，「隐私优势与能力边界」「硬约束：内存、功耗、散热、无网络」「小模型、量化与蒸馏的组合」「实践建议」各节。
