---
type: Concept
title: 流匹配与整流流
description: 流匹配与整流流直接学习从噪声到数据的速度场，使采样路径更接近直线并可压缩采样步数。
tags:
  - 扩散模型
  - 流匹配
  - 整流流
  - 采样加速
  - 生成模型
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:10:49+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:55:59+08:00
x-wiki-brain-content-hash: sha256:1c02951f04f4602f64f844bed07b55bf3b0446e2f5563f61e6a4d71b4af19eb6
sources:
  - id: frontier-diffusion-vs-ar
    resource: /raw/73-frontier-diffusion-vs-ar.md
    title: 73-frontier-diffusion-vs-ar.md
---

# 流匹配与整流流

流匹配（flow matching）与整流流（rectified flow）是扩散路线近年主流的改良方向：不再只学去噪，而是直接学习从噪声到数据的速度场，使采样路径更接近直线，从而把采样步数压缩到很少，训练目标也更简单[^frontier-diffusion-vs-ar]。

# 现象

标准扩散模型的采样开销是这条路线最直接的痛点：生成需要几十步甚至更多，且每一步都要过一遍完整网络[^frontier-diffusion-vs-ar]。与之相对，扩散的每一步都同时更新整张图（或整段视频的所有帧），单步计算量大但步数固定、不随内容长度增长[^frontier-diffusion-vs-ar]。因此问题不在单步太慢，而在步数难以继续削减。

在工程上，这表现为图像与短视频场景中扩散虽在质量与速度上都占优，但仍需依赖少步采样器进一步加速[^frontier-diffusion-vs-ar]。

# 可能原因

- 传统扩散学的是「去噪」：训练时随机取一个噪声等级，让网络预测该步的噪声或干净样本，采样必须沿这条由噪声等级序列定义的路径逐步推进[^frontier-diffusion-vs-ar]。
- 这条路径本身不够直，步数少时离散化误差大，于是只能靠增加步数换取质量[^frontier-diffusion-vs-ar]。
- 流匹配与整流流的改法是把学习目标换成速度场：直接建模从噪声到数据的输运方向，路径更接近直线，因此同样的质量可以用更少的步数达到[^frontier-diffusion-vs-ar]。

# 排查入口

判断是否该走这条路线，可以从三个入口看：

1. **采样步数与 wall-clock 是否是瓶颈**。原文指出，达到同等质量所需的采样步数与 wall-clock 时间，往往比单纯的分数更能决定一条路线能否落地[^frontier-diffusion-vs-ar]。
2. **是否需要与语言模型统一**。在需要严格按文本顺序推理、或要与语言模型共享权重的场景，自回归的统一性更有吸引力；反之以生成为主、要求画质与可控性时，扩散路线更成熟[^frontier-diffusion-vs-ar]。
3. **是否采用混合目标**。混合目标方案中文本用下一 token 预测、图像用扩散损失，在同一个 Transformer 里按模态切换损失函数，兼顾语言建模的精确与图像生成的连续[^frontier-diffusion-vs-ar]。

路线层面的整体对比见 [扩散模型与自回归生成路线对比](../concept/diffusion-vs-autoregressive-generation.md)，资料出处见 [扩散模型与自回归：图像/视频生成的路线](../source/frontier-diffusion-vs-ar.md)。原文的延伸阅读列出了 Flow Matching for Generative Modeling 与 Scaling Rectified Flow Transformers for High-Resolution Image Synthesis（整流流与多模态扩散 Transformer 的公开实践）[^frontier-diffusion-vs-ar]。

[^frontier-diffusion-vs-ar]: 73-frontier-diffusion-vs-ar.md，《扩散模型与自回归：图像/视频生成的路线》「两种生成过程」「并行度与质量权衡」「统一多模态的尝试」「评测维度」「延伸阅读」各节。
