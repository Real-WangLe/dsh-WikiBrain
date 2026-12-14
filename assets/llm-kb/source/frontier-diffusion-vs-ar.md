---
type: Source
title: 扩散模型与自回归：图像/视频生成路线（资料摘要）
description: 一份比较扩散与自回归两条生成路线在生成顺序、并行度、误差累积与工程取舍上的资料，并覆盖流匹配、统一多模态尝试与评测维度。
tags:
  - 扩散模型
  - 自回归
  - 图像生成
  - 视频生成
  - 多模态
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:10:49+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:20+08:00
x-wiki-brain-content-hash: sha256:58d5cf4a4021c9cec88f6bc35a54411e8f4a33652ee5e1ab509c9abe423fb6ef
sources:
  - id: frontier-diffusion-vs-ar
    resource: /raw/73-frontier-diffusion-vs-ar.md
    title: 73-frontier-diffusion-vs-ar.md
---

# 扩散模型与自回归：图像/视频生成路线（资料摘要）

# 资料信息

- 原始文件：`/raw/73-frontier-diffusion-vs-ar.md`，标题为「扩散模型与自回归：图像/视频生成的路线」[^frontier-diffusion-vs-ar]
- 资料性质：路线对比型综述，围绕生成顺序、并行度、误差累积与工程取舍展开，末尾附延伸阅读清单[^frontier-diffusion-vs-ar]
- 作者、版本号、发布日期、生效日期：原文未给出[^frontier-diffusion-vs-ar]
- 延伸阅读部分列出四篇公开工作：Denoising Diffusion Probabilistic Models；Scalable Diffusion Models with Transformers（DiT）；Flow Matching for Generative Modeling；Scaling Rectified Flow Transformers for High-Resolution Image Synthesis[^frontier-diffusion-vs-ar]

# 覆盖范围

## 讲了什么

**两条生成过程的机制差异。** 自回归把内容离散成 token 序列，逐个预测下一个 token，每一步以已生成前缀为条件；图像需先用 VQ-VAE 一类 tokenizer 把像素压成离散码本索引，再按行或按块展开，视频进一步把时间维切成 token。其优点是训练目标简单统一、与语言模型同构、天然支持任意条件拼接；缺点是串行解码、步数等于 token 数，且早期错误会被后续步骤当作既定事实放大（暴露偏差）[^frontier-diffusion-vs-ar]。扩散模型学习去噪：从纯噪声出发经若干步逐步去噪，训练时随机取噪声等级让网络预测该步噪声或干净样本；生成质量高、覆盖多样，但采样需几十步甚至更多，每步都要过一遍完整网络[^frontier-diffusion-vs-ar]。详见 [扩散与自回归生成路线对比](../concept/diffusion-vs-autoregressive-generation.md)。

**流匹配与整流流作为改良路线。** 资料指出流匹配（flow matching）与整流流（rectified flow）直接学习从噪声到数据的速度场，路径更接近直线，因此可把采样步数压缩到很少，训练目标也更简单[^frontier-diffusion-vs-ar]。详见 [流匹配与整流流](../concept/flow-matching-rectified-flow.md)。

**并行度与质量权衡。** 关键区别在「一步生成多少内容」：扩散每一步同时更新整张图或整段视频的所有帧，单步计算量大但步数固定、不随内容长度增长；自回归单步计算量小但步数随 token 数线性增长，长视频的串行成本难以接受[^frontier-diffusion-vs-ar]。工程分化结论是：图像与短视频上扩散在质量与速度上都占优且易用少步采样器加速；需要严格按文本顺序推理或与语言模型共享权重时自回归的统一性更有吸引力；视频方面扩散通常用时序 patch 化加三维注意力把空间与时间一起建模，代价是显存与算力随帧数快速增长[^frontier-diffusion-vs-ar]。

**统一多模态的三类尝试。** 第一类彻底离散化：图像、音频都变成 token，用同一个自回归 Transformer 建模，架构最统一，但离散化损失细节、高分辨率生成困难；第二类混合目标：文本用下一 token 预测、图像用扩散损失，在同一 Transformer 里按模态切换损失函数；第三类外挂式：理解用视觉编码器加语言模型、生成交给独立扩散头或另一个模型，工程最省事但模态间对齐较弱。资料明确表示目前没有公认最优解，以生成为主、要求画质与可控性时扩散路线成熟，以对话式编辑与理解生成为一体时混合目标更有前景[^frontier-diffusion-vs-ar]。详见 [统一多模态生成路线](../concept/unified-multimodal-generation-routes.md)、[多模态架构与融合](../concept/multimodal-architecture-and-fusion.md)。

**评测维度。** 资料给出四个维度：保真度（图像常用 FID 一类分布距离指标，视频还要看时序一致性，如帧间闪烁与物体形变，且这类指标与人类感知并不总一致，不能单独使用）；可控性（能否按布局、姿态、深度、参考图、摄像机运动等条件生成，评测应覆盖条件强度与条件冲突时的行为）；一致性（文本与生成内容的语义对齐，用多模态模型打分或人工偏好，以及长视频中的主体身份保持与物理合理性）；效率（达到同等质量所需的采样步数与 wall-clock 时间，往往比单纯分数更能决定路线能否落地）[^frontier-diffusion-vs-ar]。详见 [生成式媒体评测维度](../concept/generative-media-evaluation-dimensions.md)。

**与 token 预算相关的线索。** 资料提到自回归的步数等于 token 数、长视频串行成本随 token 数线性增长，这为多模态场景下的 token 预算取舍提供了直接依据[^frontier-diffusion-vs-ar]。详见 [多模态 token 预算](../concept/multimodal-token-budget.md)。

## 没讲什么

- 未给出任何具体模型的参数量、训练数据规模、训练成本或硬件配置[^frontier-diffusion-vs-ar]
- 未给出 FID 等指标的具体数值、阈值或基准测试排名[^frontier-diffusion-vs-ar]
- 未给出采样步数的具体数字，仅表述为「几十步甚至更多」与「压缩到很少」[^frontier-diffusion-vs-ar]
- 未给出三类统一多模态路线各自的实验对比结果[^frontier-diffusion-vs-ar]
- 未涉及音频、3D 等其他模态的具体生成方案细节[^frontier-diffusion-vs-ar]

[^frontier-diffusion-vs-ar]: 73-frontier-diffusion-vs-ar.md（/raw/73-frontier-diffusion-vs-ar.md）
