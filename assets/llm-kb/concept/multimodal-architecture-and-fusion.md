---
type: Concept
title: 多模态架构与融合时机：视觉编码器、投影层与 LLM
description: 多模态模型常见三段式架构：视觉编码器切图块输出特征、投影层映射到语言模型嵌入空间、语言模型把视觉 token 与文本 token 拼成统一序列自回归建模；并按融合时机分早融合与晚融合。
tags:
  - 多模态
  - 视觉编码器
  - 投影层
  - token化
  - 架构
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:09:44+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:19+08:00
x-wiki-brain-content-hash: sha256:288a8691b27f7f540301ecc2b16946c84027765f62bd67a56a386985494f8f8d
sources:
  - id: frontier-multimodal
    resource: /raw/72-frontier-multimodal.md
    title: 72-frontier-multimodal.md
---

# 多模态架构与融合时机：视觉编码器、投影层与 LLM

# 现象

最常见的多模态架构是三段式：视觉编码器、投影层、语言模型[^frontier-multimodal]。

1. **视觉编码器（vision encoder）**：通常是 ViT 类结构，把图像切成固定大小的图块（patch），输出一组视觉特征；这类编码器往往先在图文对上做过对比学习预训练[^frontier-multimodal]。
2. **投影层（projector）**：把视觉特征映射到语言模型的嵌入空间。简单做法是一层或两层 MLP；也有人用 Q-Former 这类重采样结构，把上百个视觉 token 压成固定的少量「查询」向量[^frontier-multimodal]。
3. **语言模型**：把视觉 token 与文本 token 拼成一条序列，统一做自回归建模[^frontier-multimodal]。

按融合时机可分为**早融合**（视觉 token 与文本 token 从一开始就在同一序列里）与**晚融合**（各自编码后再对齐）[^frontier-multimodal]。近年趋势是更早融合、更统一的架构，甚至把图像、音频离散成 token 后与文本共享词表[^frontier-multimodal]。

工程上最关键的一步不是「接上一个视觉模型」，而是把不同模态的内容转成与语言模型兼容的 token 序列——这一步决定了分辨率、时长、成本与能力上限[^frontier-multimodal]。

# 可能原因

架构差异直接决定 token 数量，而 token 数量是成本的直接来源[^frontier-multimodal]。

- **图像**：一张图被切成 P 个 patch，每个 patch 映射成一个 token；提高分辨率或减少 patch 尺寸都会线性甚至平方地增加 token 数[^frontier-multimodal]。常见折中做法是「动态分辨率 + 图块切分」：把大图按网格切成若干子图分别编码，再拼回整体[^frontier-multimodal]。
- **视频**：序列长度是「帧数 × 每帧 token 数」，均匀采样若干帧、每帧再走图像管线；一段长视频很容易产生上万 token，因此实际系统通常做时间维度的压缩、关键帧选择或分层摘要[^frontier-multimodal]。
- **音频**：有两条路线——把波形转成梅尔频谱再按固定帧率切成 token（保真但序列长），或用离散编码器（如残差向量量化）把音频压成离散码本序列（省长度但损失细节）[^frontier-multimodal]。

投影层的压缩强度也会反过来限制能力：压缩过头的投影层在 OCR 与文档理解这类考细节保真度的任务上会先崩[^frontier-multimodal]。

# 排查入口

当多模态模型在具体任务上表现异常时，先回到架构与 token 化管线定位，而不是只看综合榜单分数。

- **看分辨率与切块策略**：文档、票据类任务优先选支持高分辨率或图块切分的模型，并在预处理阶段保证短边足够大[^frontier-multimodal]。
- **看 token 预算**：一张高分辨率图的 token 数可能超过一篇短文，长视频更是如此，成本模型必须把视觉 token 单独计入[^frontier-multimodal]；预算细节见 [多模态 token 预算与序列长度](../concept/multimodal-token-budget.md)。
- **按任务拆开评测**：真正区分模型的是 OCR 与文档理解、图表与数值推理、空间与关系推理、长视频时序理解、音频等硬任务；不同模型在这些方向上强弱互补，用单一综合分排名会误判[^frontier-multimodal]。
- **区分「答对」与「猜对」**：对 OCR 类任务用精确匹配或字符错误率，而不是让另一个模型打分[^frontier-multimodal]。
- **对照常见失败模式**：细粒度计数、时序理解、图表幻觉、分辨率陷阱（缩图后小字消失但模型仍给出「看起来合理」的答案）都是架构层面的典型症状[^frontier-multimodal]。
- **区分输入侧与输出侧**：多模态输出（如图像生成）与多模态输入是两条不同的技术栈，别用输入侧的评测结论去推断输出侧质量[^frontier-multimodal]。

原始资料的整体脉络见 [72-frontier-multimodal.md](../source/frontier-multimodal.md)。

[^frontier-multimodal]: 72-frontier-multimodal.md，《多模态模型：视觉、音频与统一 token 化》——「视觉编码器 + 投影层 + LLM」「token 化与序列长度」「能力评测该看什么」「常见失败模式」「实践建议」「常见误区」各节。
