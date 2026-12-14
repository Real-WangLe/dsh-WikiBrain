---
type: Procedure
title: 多模态模型落地检查清单：分辨率、定位与拒答
description: 面向文档票据、精确数值、长视频与多模态输出的落地检查：优先高分辨率或图块切分模型、先输出定位信息再裁剪二次识别、长视频先切镜头抽关键帧再摘要、区分输入与输出技术栈，并把看不清时明确拒答设计进去。
tags:
  - 多模态
  - 模型选型
  - OCR
  - 落地检查
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:09:44+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:31+08:00
x-wiki-brain-content-hash: sha256:5e045e460683e7fe114507e0969cd5ae0179ce99a308187659c07fb040ada3ce
sources:
  - id: frontier-multimodal
    resource: /raw/72-frontier-multimodal.md
    title: 72-frontier-multimodal.md
---

# 多模态模型落地检查清单：分辨率、定位与拒答

## 适用条件

本清单适用于把多模态模型接入实际业务的评审环节，尤其是以下四类任务：文档与票据理解（小字、表格线、公式、印章、手写）、图表与数值推理、长视频时序理解、以及多模态输出（如图像生成）[^frontier-multimodal]。

使用前提是先理解多模态的 token 化管线：视觉编码器把图像切成图块（patch）输出视觉特征，投影层把特征映射到语言模型嵌入空间，语言模型再把视觉 token 与文本 token 拼成一条序列统一自回归建模[^frontier-multimodal]。分辨率、时长、成本与能力上限都由这条管线决定，因此检查项也围绕它展开；token 成本的估算方法见 [多模态 token 预算](../concept/multimodal-token-budget.md)。

若尚未确定候选模型，先走 [模型选型流程](../procedure/model-selection-workflow.md)，再回到本清单做落地核对。

## 步骤

1. **确认分辨率策略。** 对文档、票据类任务，优先选支持高分辨率或图块切分（动态分辨率 + 网格切子图再拼回）的模型，并在预处理阶段保证短边足够大[^frontier-multimodal]。
2. **核对 token 预算。** 一张图被切成 P 个 patch、每个 patch 映射成一个 token，提高分辨率或减小 patch 尺寸都会线性甚至平方地增加 token 数；把视觉 token 单独计入成本模型，不要只按文本长度估算[^frontier-multimodal]。
3. **对精确数值改为两段式。** 需要精确数值时，先让模型输出定位信息（坐标、区域描述），再基于裁剪图做二次识别，比一次性问答可靠[^frontier-multimodal]。
4. **长视频先切分再摘要。** 不要整段塞入：先做镜头切分与关键帧抽取，再用文本摘要串联；视频的 token 量是「帧数 × 每帧 token 数」，长视频很容易产生上万 token[^frontier-multimodal]。
5. **区分输入侧与输出侧技术栈。** 多模态输出（如图像生成）与多模态输入是两条不同的技术栈，不要用输入侧的评测结论去推断输出侧质量[^frontier-multimodal]。
6. **把拒答设计进去。** 当图像模糊、分辨率不足时，让模型明确说看不清，而不是编造答案[^frontier-multimodal]。
7. **按任务拆开评测。** 不要用单一综合分排名；OCR 类任务用精确匹配或字符错误率，而不是让另一个模型打分，并区分「答对了」与「猜对了」[^frontier-multimodal]。各类硬任务与失败模式的对照见 [多模态评测与失败模式](../concept/multimodal-evaluation-and-failure-modes.md)。
8. **回看原始资料。** 上述结论的上下文与延伸阅读见 [多模态前沿资料摘要](../source/frontier-multimodal.md)。

## 注意

- **分辨率陷阱最难发现**：缩图后小字消失，模型却仍给出「看起来合理」的答案，错误极难察觉；因此预处理阶段的短边尺寸要作为硬性检查项，而不是可调参数[^frontier-multimodal]。
- **细粒度计数几乎必然出错**：数清十几个物体、数表格行数这类需求，不要指望靠提示词解决，视觉 token 的池化已丢失实例级信息[^frontier-multimodal]。
- **图表幻觉要防**：模型可能读出图上不存在的数值，或用训练里见过的典型值替代实际值，数值类结论必须能回溯到裁剪图[^frontier-multimodal]。
- **时序理解易错**：把「先开后关」看成「先关后开」、混淆相邻镜头的事件顺序，是长视频任务的典型失败[^frontier-multimodal]。
- **别把多模态当成「加一个视觉塔」**：真正的难点在数据配比、对齐训练与 token 预算分配[^frontier-multimodal]。
- **投影层压缩过头的模型会先崩**：OCR 与文档理解考的是分辨率与视觉编码器的细节保真度，压缩过度的投影层在这类任务上最先失效[^frontier-multimodal]。

[^frontier-multimodal]: 72-frontier-multimodal.md，《多模态模型：视觉、音频与统一 token 化》——「实践建议」「常见失败模式」「常见误区」「能力评测该看什么」各节。
