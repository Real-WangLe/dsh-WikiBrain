---
type: Concept
title: 统一多模态理解与生成的三类路线
description: 统一理解与生成的三类路线：全离散自回归、按模态切换损失的混合目标、以及理解模型外挂扩散头的组合方案。
tags:
  - 多模态
  - 统一模型
  - 扩散模型
  - 自回归
  - 架构选型
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:10:49+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:58:44+08:00
x-wiki-brain-content-hash: sha256:ae7f6b684ff09d67b398d47c756a2ccf8b5cea04de299076f86a6f3a1ce57639
sources:
  - id: frontier-diffusion-vs-ar
    resource: /raw/73-frontier-diffusion-vs-ar.md
    title: 73-frontier-diffusion-vs-ar.md
---

# 统一多模态理解与生成的三类路线

「一个模型既能理解又能生成」是当前热点，原文把已有尝试归为三类路线：彻底离散化、混合目标、外挂式[^frontier-diffusion-vs-ar]。三者的差别不在参数量，而在「生成过程用什么形式表达」以及「损失函数是否随模态切换」。

## 现象

三类路线在架构与能力上呈现不同面貌：

1. **全离散自回归**：把图像、音频都变成 token，用同一个自回归 Transformer 建模。架构最统一，但离散化会损失细节，高分辨率生成困难[^frontier-diffusion-vs-ar]。
2. **混合目标**：文本用下一 token 预测，图像用扩散损失，在同一个 Transformer 里按模态切换损失函数，兼顾语言建模的精确与图像生成的连续[^frontier-diffusion-vs-ar]。
3. **外挂式**：理解用视觉编码器加语言模型，生成交给独立的扩散头或另一个模型。工程上最省事，但模态间对齐较弱[^frontier-diffusion-vs-ar]。

原文明确指出目前没有公认最优解，选择更多取决于目标：以生成为主、要求画质与可控性，扩散路线成熟；以对话式编辑与理解生成为一体，混合目标更有前景[^frontier-diffusion-vs-ar]。

## 可能原因

三类路线的分化，根源是自回归与扩散在生成过程上的根本差异[^frontier-diffusion-vs-ar]：

- **自回归**把内容离散成 token 序列逐个预测，训练目标简单统一、与语言模型同构，天然支持任意条件拼接；代价是串行解码、步数等于 token 数，且早期错误会被后续步骤当作既定事实继续放大（暴露偏差）[^frontier-diffusion-vs-ar]。
- **扩散**学习去噪，从纯噪声出发逐步去噪得到样本，质量高、覆盖多样；但采样需要几十步甚至更多，每步都要过一遍完整网络[^frontier-diffusion-vs-ar]。流匹配与整流流直接学习从噪声到数据的速度场，路径更接近直线，可把采样步数压缩到很少[^frontier-diffusion-vs-ar]。
- **并行度差异**：扩散每一步同时更新整张图（或整段视频的所有帧），单步计算量大但步数固定、不随内容长度增长；自回归单步计算量小但步数随 token 数线性增长，长视频的串行成本难以接受[^frontier-diffusion-vs-ar]。

因此「全离散」继承了自回归的统一性却继承了离散化的细节损失；「混合目标」试图同时拿到语言建模的精确与图像生成的连续；「外挂式」用组合换取工程可行性，牺牲模态间对齐[^frontier-diffusion-vs-ar]。

## 排查入口

选型时可按以下顺序判断：

1. **先看目标形态**：以生成为主、要求画质与可控性 → 扩散路线更成熟；以对话式编辑与理解生成为一体 → 混合目标更有前景[^frontier-diffusion-vs-ar]。
2. **再看是否需要与语言模型共享权重、严格按文本顺序推理**：这类场景下自回归的统一性更有吸引力[^frontier-diffusion-vs-ar]。
3. **核对分辨率与细节要求**：高分辨率生成困难是全离散路线的已知短板[^frontier-diffusion-vs-ar]。
4. **核对模态间对齐要求**：外挂式方案对齐较弱，若产品依赖跨模态强对齐需谨慎[^frontier-diffusion-vs-ar]。
5. **最后看效率**：达到同等质量所需的采样步数与 wall-clock 时间，往往比单纯的分数更能决定一条路线能否落地[^frontier-diffusion-vs-ar]。

评测时还需注意：FID 一类分布距离指标与人类感知并不总一致，不能单独使用；视频还要看时序一致性（帧间是否闪烁、物体是否形变）；可控性应覆盖条件强度与条件冲突时的行为；一致性包括文本与生成内容的语义对齐、长视频中的主体身份保持与物理合理性[^frontier-diffusion-vs-ar]。

相关页面：

- [扩散模型与自回归：图像/视频生成的路线](../source/frontier-diffusion-vs-ar.md)
- [扩散与自回归生成](../concept/diffusion-vs-autoregressive-generation.md)
- [多模态架构与融合](../concept/multimodal-architecture-and-fusion.md)
- [多模态 token 预算](../concept/multimodal-token-budget.md)

[^frontier-diffusion-vs-ar]: 73-frontier-diffusion-vs-ar.md，「统一多模态的尝试」「两种生成过程」「并行度与质量权衡」「评测维度」各节
