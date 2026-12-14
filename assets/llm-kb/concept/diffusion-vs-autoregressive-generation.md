---
type: Concept
title: 扩散与自回归生成路线对比
description: 比较扩散与自回归在生成顺序、单步并行度、误差累积与长视频串行成本上的差异，并给出图像/视频路线的工程取舍。
tags:
  - 扩散模型
  - 自回归
  - 图像生成
  - 视频生成
  - 多模态
  - 路线选型
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:10:49+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:55:34+08:00
x-wiki-brain-content-hash: sha256:4db8b0f775c4a1e7cd04636b25a14c8319f5f99f23a087c4688ab8218d7def66
sources:
  - id: frontier-diffusion-vs-ar
    resource: /raw/73-frontier-diffusion-vs-ar.md
    title: 73-frontier-diffusion-vs-ar.md
---

# 扩散与自回归生成路线对比

## 现象

文本生成几乎被自回归（autoregressive, AR）一统，而图像与视频生成长期是扩散（diffusion）的主场；两条路线在生成顺序、并行度与误差累积方式上根本不同[^frontier-diffusion-vs-ar]。

- **自回归**：把内容离散成 token 序列，逐个预测下一个 token，每一步都以已生成的前缀为条件；图像先用 tokenizer（VQ-VAE 一类）把像素压成离散码本索引，再按行或按块展开，视频进一步把时间维也切成 token[^frontier-diffusion-vs-ar]。
- **扩散**：学习去噪，从纯噪声出发经若干步逐步去除噪声得到样本；训练时随机取一个噪声等级，让网络预测该步的噪声或干净样本[^frontier-diffusion-vs-ar]。
- **串行成本**：自回归串行解码，步数等于 token 数，长视频的串行成本会变得难以接受；扩散采样需要几十步甚至更多，每步都要过一遍完整网络[^frontier-diffusion-vs-ar]。
- **并行度**：扩散的每一步同时更新整张图（或整段视频的所有帧），单步计算量大但步数固定、不随内容长度增长；自回归单步计算量小但步数随 token 数线性增长[^frontier-diffusion-vs-ar]。

## 可能原因

差异来自表示形式与训练目标的不同，而不是单纯的实现细节[^frontier-diffusion-vs-ar]。

- **误差累积方式**：自回归的早期错误会被后续步骤当作既定事实继续放大（暴露偏差）；扩散没有这种前缀依赖，生成质量高、覆盖多样[^frontier-diffusion-vs-ar]。
- **训练目标的统一性**：自回归训练目标简单统一、与语言模型同构，天然支持任意条件拼接；扩散则以去噪为目标，采样步数是主要代价[^frontier-diffusion-vs-ar]。
- **采样加速的改良路线**：流匹配（flow matching）与整流流（rectified flow）直接学习从噪声到数据的速度场，路径更接近直线，因此可以把采样步数压缩到很少，训练目标也更简单，详见[流匹配与整流流](../concept/flow-matching-rectified-flow.md)[^frontier-diffusion-vs-ar]。
- **视频的额外代价**：视频方面扩散模型通常用时序 patch 化加三维注意力，把空间与时间一起建模，代价是显存与算力随帧数快速增长[^frontier-diffusion-vs-ar]。

## 排查入口

选型时按目标逐条对照，而不是比较单一分数[^frontier-diffusion-vs-ar]。

1. **以画质与可控性为主**：图像与短视频上扩散在质量与速度上都占优，且易于用少步采样器加速，扩散路线更成熟[^frontier-diffusion-vs-ar]。
2. **需要严格按文本顺序推理，或要与语言模型共享权重**：自回归的统一性更有吸引力[^frontier-diffusion-vs-ar]。
3. **要「一个模型既能理解又能生成」**：路线大致分三类——彻底离散化、混合目标、外挂式，各自在架构统一性、生成细节与工程成本上取舍不同，见[统一多模态生成路线](../concept/unified-multimodal-generation-routes.md)；离散化带来的细节损失与高分辨率困难，也与[多模态 token 预算](../concept/multimodal-token-budget.md)直接相关[^frontier-diffusion-vs-ar]。
4. **按评测维度验收**：保真度（图像常用 FID 一类分布距离指标，视频还要看帧间闪烁、物体形变等时序一致性）、可控性（布局、姿态、深度、参考图、摄像机运动，以及条件强度与条件冲突时的行为）、一致性（文本与生成内容的语义对齐、长视频中的主体身份保持与物理合理性）、效率（达到同等质量所需的采样步数与 wall-clock 时间）[^frontier-diffusion-vs-ar]。
5. **注意指标局限**：FID 一类指标与人类感知并不总一致，不能单独使用[^frontier-diffusion-vs-ar]。

目前没有公认最优解，选择更多取决于目标：以生成为主、要求画质与可控性，扩散路线成熟；以对话式编辑与理解生成为一体，混合目标更有前景[^frontier-diffusion-vs-ar]。架构层面的融合方式另见[多模态架构与融合](../concept/multimodal-architecture-and-fusion.md)；本页结论的原始出处见[扩散与自回归：图像/视频生成的路线](../source/frontier-diffusion-vs-ar.md)。

[^frontier-diffusion-vs-ar]: 73-frontier-diffusion-vs-ar.md，「两种生成过程」「并行度与质量权衡」「统一多模态的尝试」「评测维度」各节。
