---
type: Source
title: 评测污染：来源、检测与缓解（资料摘要）
description: 一份讲评测污染三条来源、n-gram/向量/扰动三类检测、私有留出集与动态生成等缓解手段，以及排名解读与内部防污染清单的资料。
tags:
  - 评测污染
  - 基准评测
  - 数据泄漏
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:16:37+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:13+08:00
x-wiki-brain-content-hash: sha256:1b1ff3780da73a5da83ab380d006a88c173dce8f73dec822d41d6af191d20a52
sources:
  - id: eval-contamination
    resource: /raw/42-eval-contamination.md
    title: 42-eval-contamination.md
---

# 评测污染：来源、检测与缓解（资料摘要）

# 资料信息

- 资料标题：评测污染：来源、检测与缓解[^eval-contamination]
- 原始文件：`/raw/42-eval-contamination.md`[^eval-contamination]
- 版本、作者、生效日期：原文未给出[^eval-contamination]
- 主题定位：把评测污染（contamination / leakage）当作一个「必须被度量和披露的偏差来源」，而不是可以彻底消除的问题[^eval-contamination]

# 覆盖范围

## 讲了什么

- **污染的来源**：预训练语料转载、后训练数据由强模型生成导致的间接泄漏、公开答案与测试用例，以及只靠题面模板与选项分布猜对的「格式泄漏」；并指出污染程度与模型规模、训练数据量、基准流行度相关[^eval-contamination]。
- **检测手段**：n-gram 长片段重叠（常见量级是十几个词以上的连续片段）、embedding 向量近似、扰动变体重测，以及「只给题面不给选项」的补全命中率检查[^eval-contamination]。
- **缓解手段**：私有留出集、动态生成、按训练截止日期做时间切分、延迟公开题目与答案[^eval-contamination]。
- **对排名解读的影响**：污染是不均匀的，越流行越早发布的基准污染越重，因此「新基准上差距变小、旧基准上差距很大」本身就是信号[^eval-contamination]。
- **内部评测防污染清单**：控制知悉范围、题库与答案分离、记录题目版本与抽样种子、定期做扰动体检、保密约定、对外只给聚合统计[^eval-contamination]。

## 没讲什么

- 没有给出任何具体的污染率阈值、n-gram 长度取值、embedding 相似度阈值或可接受的分数下降幅度，只说明「阈值难定、误报多」[^eval-contamination]。
- 没有给出具体基准的污染测量结果或厂商案例数据[^eval-contamination]。
- 延伸阅读只列出 LiveCodeBench、Humanity's Last Exam、MMLU-Pro、HELM 四个条目名称，未展开内容[^eval-contamination]。

## 关联页面

- 污染的定义、来源与检测原理：[基准去污染](../concept/benchmark-decontamination.md)[^eval-contamination]
- 分数虚高与刷分的另一面：[基准饱和与刷分](../concept/benchmark-saturation-and-gaming.md)[^eval-contamination]
- 选型时如何避开被污染的基准：[基准选型清单](../procedure/benchmark-selection-checklist.md)[^eval-contamination]
- 自建评测集的落地检查项：[内部评测防污染清单](../procedure/internal-eval-contamination-checklist.md)[^eval-contamination]

[^eval-contamination]: 评测污染：来源、检测与缓解（`/raw/42-eval-contamination.md`）
