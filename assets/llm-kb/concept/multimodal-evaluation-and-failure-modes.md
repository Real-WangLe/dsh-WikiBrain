---
type: Concept
title: 多模态评测任务与常见失败模式
description: 区分多模态模型要看 OCR 与文档理解、图表与数值推理、空间关系推理、长视频时序理解与音频任务等硬任务；评测需区分答对与猜对，OCR 类用精确匹配或字符错误率而非另一个模型打分，并注意细粒度计数、文字渲染、时序混淆、图表幻觉与分辨率陷阱等失败模式。
tags:
  - 多模态
  - 评测
  - 失败模式
  - OCR
  - 视频理解
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:09:44+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:21+08:00
x-wiki-brain-content-hash: sha256:c9bc9d20717c1c87be865443230b4fd205158d827c725a90799960e78d0d9654
sources:
  - id: frontier-multimodal
    resource: /raw/72-frontier-multimodal.md
    title: 72-frontier-multimodal.md
---

# 多模态评测任务与常见失败模式

## 现象

通用图文榜单上各家模型往往「看起来都不错」，分数拉不开差距；真正能区分模型强弱的是几类硬任务[^frontier-multimodal]：

- **OCR 与文档理解**：小字、表格线、公式、印章、手写。考的是分辨率与视觉编码器的细节保真度，压缩过头的投影层会最先崩掉[^frontier-multimodal]。
- **图表与数值推理**：读坐标轴、比较柱高、追踪图例，考的是空间定位与数值对齐[^frontier-multimodal]。
- **空间与关系推理**：左右、上下、遮挡、相对位置[^frontier-multimodal]。
- **长视频时序理解**：动作先后、因果、跨镜头指代[^frontier-multimodal]。
- **音频**：语音转写、说话人区分、非语音事件、音乐结构[^frontier-multimodal]。

另一个典型现象是「答对」与「猜对」难以区分：模型给出的答案看似合理，实际并未真正读到图上的信息，尤其在缩图之后小字消失、模型仍输出「看起来合理」的答案时，错误极难发现[^frontier-multimodal]。

## 可能原因

这些失败模式大多可以回溯到多模态的 token 化管线——视觉编码器切图块、投影层映射到语言模型嵌入空间、再与文本 token 拼成一条序列统一自回归建模；视觉 token 的数量直接决定成本与能力上限[^frontier-multimodal]。

- **细粒度计数**：数清十几个物体、数表格行数几乎必然出错，原因是视觉 token 的池化丢失了实例级信息[^frontier-multimodal]。
- **文字渲染**：让模型「画一张带文字的图」时拼写错误频发；这是生成侧（扩散解码）的问题，与理解侧不是同一回事，不能用输入侧的评测结论去推断输出侧质量[^frontier-multimodal]。
- **时序理解**：把「先开后关」看成「先关后开」，或混淆相邻镜头的事件顺序[^frontier-multimodal]。
- **图表幻觉**：读出图上不存在的数值，或用训练里见过的典型值替代实际值[^frontier-multimodal]。
- **分辨率陷阱**：缩图后小字消失，模型却仍给出「看起来合理」的答案[^frontier-multimodal]。
- **成本被低估**：一张高分辨率图的 token 数可能超过一篇短文，长视频更是如此，成本模型必须把视觉 token 单独计入[^frontier-multimodal]。

## 排查入口

1. **按任务拆开评测，不要用单一综合分排名**：不同模型在 OCR、图表、视频上强弱互补，选型要按任务拆开看[^frontier-multimodal]。任务与业务的对应关系见 [评测基准到业务映射](../concept/benchmark-to-business-mapping.md)。
2. **区分答对与猜对**：对 OCR 类任务用精确匹配或字符错误率，而不是让另一个模型打分[^frontier-multimodal]。模型互评的适用边界与风险见 [LLM 作为评审](../concept/llm-as-a-judge.md)。
3. **文档、票据类任务**：优先选支持高分辨率或图块切分的模型，并在预处理阶段保证短边足够大[^frontier-multimodal]。
4. **需要精确数值时**：让模型先输出定位信息（坐标、区域描述），再基于裁剪图二次识别，比一次性问答可靠[^frontier-multimodal]。
5. **长视频不要整段塞入**：先做镜头切分与关键帧抽取，再用文本摘要串联[^frontier-multimodal]。
6. **把「拒答」设计进去**：当图像模糊、分辨率不足时，让模型明确说看不清，而不是编造[^frontier-multimodal]。
7. **上线前逐项核对**：见 [多模态部署检查清单](../procedure/multimodal-deployment-checklist.md)。

原文未给出具体的基准分数、分辨率阈值或 token 上限数值，落地时需按自有数据另行标定[^frontier-multimodal]。本页结论的完整出处见 [72-frontier-multimodal.md](../source/frontier-multimodal.md)。

[^frontier-multimodal]: 72-frontier-multimodal.md，《多模态模型：视觉、音频与统一 token 化》——「能力评测该看什么」「常见失败模式」「实践建议」「常见误区」各节。
