---
type: Concept
title: 多模态 token 预算：图像分辨率、视频帧与音频编码
description: 视觉 token 数量是成本直接来源：图像按 patch 数计 token，提高分辨率或减小 patch 尺寸会线性甚至平方增加长度；视频为帧数乘每帧 token 数，长视频容易产生上万 token；音频有梅尔频谱切 token 与离散编码器压成码本序列两条路线。
tags:
  - 多模态
  - token 预算
  - 成本模型
  - 视觉编码
  - 音频编码
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:09:44+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:22+08:00
x-wiki-brain-content-hash: sha256:d32ed1a6c040b3e0ba7812030598fff5d269fc1d3491a386e1a6a12cf3ed447d
sources:
  - id: frontier-multimodal
    resource: /raw/72-frontier-multimodal.md
    title: 72-frontier-multimodal.md
---

# 多模态 token 预算：图像分辨率、视频帧与音频编码

## 现象

多模态模型把图像、音频、视频转成与语言模型兼容的 token 序列，这条 token 化管线直接决定了分辨率、时长、成本与能力上限[^frontier-multimodal]。

- 视觉 token 的数量是成本的直接来源：一张图被切成 P 个 patch，每个 patch 映射成一个 token[^frontier-multimodal]。
- 视频的序列长度是「帧数 × 每帧 token 数」，一段长视频很容易产生上万 token[^frontier-multimodal]。
- 音频两条路线的长度差异明显：梅尔频谱切 token 保真但序列长，离散编码器压成码本序列省长度但损失细节[^frontier-multimodal]。
- 一张高分辨率图的 token 数可能超过一篇短文，长视频更是如此，因此成本模型必须把视觉 token 单独计入[^frontier-multimodal]。

token 化管线的整体位置见 [多模态架构与融合方式](../concept/multimodal-architecture-and-fusion.md)，原始资料摘要见 [多模态模型：视觉、音频与统一 token 化](../source/frontier-multimodal.md)。

## 可能原因

序列长度膨胀来自几个可分别调节的环节：

1. **patch 切分粒度**：提高分辨率或减少 patch 尺寸，都会线性甚至平方地增加 token 数[^frontier-multimodal]。
2. **动态分辨率 + 图块切分**：把大图按网格切成若干子图分别编码，再拼回整体，以在细节与长度之间折中——细节保住了，长度也随之上升[^frontier-multimodal]。
3. **投影层的重采样强度**：简单做法是一层或两层 MLP；也有人用 Q-Former 这类重采样结构，把上百个视觉 token 压成固定的少量「查询」向量[^frontier-multimodal]。压缩过头的投影层会先在 OCR 类任务上崩掉[^frontier-multimodal]。
4. **视频的时间维度**：均匀采样若干帧、每帧再走图像管线，帧数与每帧 token 数相乘；实际系统通常做时间维度的压缩、关键帧选择或分层摘要[^frontier-multimodal]。
5. **音频编码路线选择**：波形转梅尔频谱后按固定帧率切 token，或改用残差向量量化等离散编码器压成离散码本序列[^frontier-multimodal]。

## 排查入口

核算与压缩 token 预算时，按下面几条入手：

- **先算清视觉 token**：把视觉 token 单独计入成本模型，不要只按文本长度估算；估算方法见 [token 数量估算](../concept/token-count-estimation.md)，成本换算见 [推理成本模型](../concept/inference-cost-model.md)[^frontier-multimodal]。
- **文档、票据类任务**：优先选支持高分辨率或图块切分的模型，并在预处理阶段保证短边足够大[^frontier-multimodal]。
- **需要精确数值时**：让模型先输出定位信息（坐标、区域描述），再基于裁剪图二次识别，比一次性问答可靠[^frontier-multimodal]。
- **长视频不要整段塞入**：先做镜头切分与关键帧抽取，再用文本摘要串联[^frontier-multimodal]。
- **警惕分辨率陷阱**：缩图后小字消失，模型却仍给出「看起来合理」的答案，错误极难发现；应把「拒答」设计进去，图像模糊或分辨率不足时明确说看不清[^frontier-multimodal]。
- **别混淆输入与输出**：多模态输出（如图像生成）与多模态输入是两条不同的技术栈，不能用输入侧的评测结论推断输出侧质量[^frontier-multimodal]。

落地检查项汇总在 [多模态部署检查清单](../procedure/multimodal-deployment-checklist.md)。

[^frontier-multimodal]: 72-frontier-multimodal.md，「token 化与序列长度」「能力评测该看什么」「常见失败模式」「实践建议」「常见误区」各节。
