---
type: Concept
title: 生成媒体评测维度：保真度、可控性、一致性与效率
description: 生成媒体评测的四个维度：保真度与视频时序一致性、可控性、语义与主体一致性、以及达到同等质量的采样步数与墙钟效率。
tags:
  - 生成媒体
  - 评测
  - 扩散模型
  - 自回归
  - 视频生成
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:10:49+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:56:03+08:00
x-wiki-brain-content-hash: sha256:933831543a0ec77c31ebace2584016b191bdd7d1f2ce8eafa560b6c7d59d40c7
sources:
  - id: frontier-diffusion-vs-ar
    resource: /raw/73-frontier-diffusion-vs-ar.md
    title: 73-frontier-diffusion-vs-ar.md
---

# 生成媒体评测维度：保真度、可控性、一致性与效率

## 现象

生成媒体的质量不能用一个分数概括，实际评测中常见四类可观察现象：

- **保真度不足**：图像层面表现为分布层面的偏差，常用 FID 一类分布距离指标衡量；视频层面还要看时序一致性，即帧间是否闪烁、物体是否形变[^frontier-diffusion-vs-ar]。
- **指标与感知脱节**：FID 这类指标与人类感知并不总一致，不能单独使用[^frontier-diffusion-vs-ar]。
- **可控性缺失**：无法按布局、姿态、深度、参考图、摄像机运动等条件生成，或条件强度变化、条件之间冲突时行为不可预期[^frontier-diffusion-vs-ar]。
- **一致性与效率不达标**：文本与生成内容语义不对齐、长视频中主体身份漂移或物理不合理；以及达到同等质量所需采样步数与 wall-clock 时间过高[^frontier-diffusion-vs-ar]。

## 可能原因

四个维度的表现差异，根源多在生成路线的结构差别上：

- **并行度不同**。扩散的每一步同时更新整张图（或整段视频的所有帧），单步计算量大但步数固定、不随内容长度增长；自回归单步计算量小，但步数随 token 数线性增长，长视频的串行成本会变得难以接受[^frontier-diffusion-vs-ar]。这直接决定了效率维度的量级差异。
- **采样步数成本**。扩散采样需要几十步甚至更多，每步都要过一遍完整网络；流匹配（flow matching）与整流流（rectified flow）直接学习从噪声到数据的速度场，路径更接近直线，因此可以把采样步数压缩到很少[^frontier-diffusion-vs-ar]。
- **误差累积方式不同**。自回归把内容离散成 token 序列逐个预测，早期错误会被后续步骤当作既定事实继续放大（暴露偏差），影响语义与主体一致性[^frontier-diffusion-vs-ar]。
- **离散化的细节损失**。彻底离散化路线把图像、音频都变成 token 用同一个自回归 Transformer 建模，架构最统一，但离散化会损失细节，高分辨率生成困难[^frontier-diffusion-vs-ar]。
- **视频的时空建模代价**。扩散模型通常用时序 patch 化加三维注意力，把空间与时间一起建模，代价是显存与算力随帧数快速增长[^frontier-diffusion-vs-ar]。

## 排查入口

按四个维度分别进入：

1. **保真度与时序一致性**：图像看分布距离指标，视频额外检查帧间闪烁与物体形变；注意指标与感知不一致，需与人工判断并用[^frontier-diffusion-vs-ar]。
2. **可控性**：评测应覆盖条件强度与条件冲突时的行为，条件类型包括布局、姿态、深度、参考图、摄像机运动[^frontier-diffusion-vs-ar]。
3. **一致性**：文本与生成内容的语义对齐（用多模态模型打分或人工偏好），以及长视频中的主体身份保持、物理合理性[^frontier-diffusion-vs-ar]。
4. **效率**：记录达到同等质量所需的采样步数与 wall-clock 时间，这往往比单纯的分数更能决定一条路线能否落地[^frontier-diffusion-vs-ar]。

路线层面的取舍与混用判断，见 [扩散模型与自回归生成](../concept/diffusion-vs-autoregressive-generation.md)；失效模式与多模态打分方法见 [多模态评测与失效模式](../concept/multimodal-evaluation-and-failure-modes.md)；指标与基准的分类体系见 [评测基准分类](../concept/eval-benchmark-taxonomy.md)；本页所依据的原始资料摘要见 [73-frontier-diffusion-vs-ar.md](../source/frontier-diffusion-vs-ar.md)。

原文未给出各维度的具体阈值、步数上限或基准分数。

[^frontier-diffusion-vs-ar]: 73-frontier-diffusion-vs-ar.md，「并行度与质量权衡」「统一多模态的尝试」「评测维度」三节。
