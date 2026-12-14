---
type: Source
title: 多模态模型：视觉、音频与统一 token 化（资料摘要）
description: 一份讲多模态模型如何把图像、视频与音频转成语言模型兼容 token 序列的资料，覆盖三段式架构、token 成本、评测任务、失败模式与实践建议。
tags:
  - 多模态
  - 视觉编码器
  - token 化
  - 评测
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:09:44+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:25+08:00
x-wiki-brain-content-hash: sha256:d61c05f12f918e04c3a0e4014c9e56614085e6aa5651f7c2aa5d9cceb94f09c1
sources:
  - id: frontier-multimodal
    resource: /raw/72-frontier-multimodal.md
    title: 72-frontier-multimodal.md
---

# 多模态模型：视觉、音频与统一 token 化（资料摘要）

# 资料信息

- 资料标题：多模态模型：视觉、音频与统一 token 化[^frontier-multimodal]
- 原始文件：`/raw/72-frontier-multimodal.md`[^frontier-multimodal]
- 版本号、作者、生效日期：原文未给出[^frontier-multimodal]
- 资料性质：面向工程选型与排障的概念性说明，不是厂商规格书，不含具体型号参数表[^frontier-multimodal]

# 覆盖范围

## 讲了什么

资料的核心主张是：多模态工程的关键一步不是「接上一个视觉模型」，而是把不同模态的内容转成与语言模型兼容的 token 序列，这一步决定了分辨率、时长、成本与能力上限[^frontier-multimodal]。围绕这条主线，资料覆盖四块内容：

1. **三段式架构**：视觉编码器（ViT 类结构，把图像切成固定大小 patch）→ 投影层（一层或两层 MLP，或用 Q-Former 这类重采样结构把上百个视觉 token 压成固定的少量查询向量）→ 语言模型（视觉 token 与文本 token 拼成一条序列做自回归建模）；并按融合时机区分早融合与晚融合，指出近年趋势是更早融合、更统一的架构，甚至把图像、音频离散成 token 后与文本共享词表[^frontier-multimodal]。详见 [多模态架构与融合](../concept/multimodal-architecture-and-fusion.md)。
2. **token 化与序列长度**：视觉 token 数量是成本的直接来源；提高分辨率或减小 patch 尺寸会线性甚至平方地增加 token 数；常见折中手段是「动态分辨率 + 图块切分」。视频按「帧数 × 每帧 token 数」计算，一段长视频很容易产生上万 token，因此实际系统做时间维度压缩、关键帧选择或分层摘要。音频有两条路线：梅尔频谱按固定帧率切 token（保真但序列长），或用残差向量量化等离散编码器压成码本序列（省长度但损失细节）[^frontier-multimodal]。详见 [多模态 token 预算](../concept/multimodal-token-budget.md)。
3. **能力评测**：通用图文榜单容易「看起来都不错」，真正区分模型的是 OCR 与文档理解、图表与数值推理、空间与关系推理、长视频时序理解、音频（语音转写、说话人区分、非语音事件、音乐结构）这几类硬任务；评测要区分「答对了」与「猜对了」，OCR 类任务应用精确匹配或字符错误率，而不是让另一个模型打分[^frontier-multimodal]。
4. **失败模式与实践建议**：细粒度计数、文字渲染、时序理解、图表幻觉、分辨率陷阱是五类典型失败；实践上建议文档票据类任务优先选支持高分辨率或图块切分的模型、精确数值先输出定位信息再基于裁剪图二次识别、长视频先做镜头切分与关键帧抽取再用文本摘要串联、把「拒答」设计进去[^frontier-multimodal]。详见 [多模态评测与失败模式](../concept/multimodal-evaluation-and-failure-modes.md) 与 [多模态部署检查清单](../procedure/multimodal-deployment-checklist.md)。

## 没讲什么

- 没有给出任何具体模型的参数量、上下文长度、token 单价或吞吐指标，原文未给出[^frontier-multimodal]。
- 没有给出 patch 尺寸、采样帧率、梅尔滤波器组数等可配置参数的具体取值，原文未给出[^frontier-multimodal]。
- 没有涉及训练数据配比的具体比例、对齐训练的超参设置，只提到「难点在数据配比、对齐训练与 token 预算分配」[^frontier-multimodal]。
- 没有覆盖多模态输出（图像生成）侧的技术细节，资料明确把多模态输出与多模态输入视为两条不同的技术栈，并提醒不要用输入侧的评测结论推断输出侧质量[^frontier-multimodal]。

## 资料列出的常见误区

- 误区一：以为多模态就是「加一个视觉塔」，而真正的难点在数据配比、对齐训练与 token 预算分配[^frontier-multimodal]。
- 误区二：用单一综合分排名；不同模型在 OCR、图表、视频上强弱互补，选型要按任务拆开看[^frontier-multimodal]。
- 误区三：忽略 token 成本；一张高分辨率图的 token 数可能超过一篇短文，长视频更是如此，成本模型必须把视觉 token 单独计入[^frontier-multimodal]。

## 延伸阅读（资料原文列出）

Visual Instruction Tuning；Flamingo: a Visual Language Model for Few-Shot Learning；BLIP-2: Bootstrapping Language-Image Pre-training with Frozen Image Encoders and Large Language Models；Qwen-VL: A Versatile Vision-Language Model for Understanding, Localization, Text Reading, and Beyond；GPT-4V(ision) System Card[^frontier-multimodal]。

[^frontier-multimodal]: 72-frontier-multimodal.md（多模态模型：视觉、音频与统一 token 化）
