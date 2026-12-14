---
type: Concept
title: 正文抽取与质量过滤
description: 从 HTML 抽取主体文本、做语言识别分流，再用启发式规则与模型打分两层过滤低质量文档。
tags:
  - 预训练数据
  - 数据清洗
  - 质量过滤
  - 正文抽取
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:47:45+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:19+08:00
x-wiki-brain-content-hash: sha256:ccb8dbeb5ad1e18d10af7e7953e15ac0842a9320eb4bdb32c94d1b4bf77d94f0
sources:
  - id: pretrain-data-pipeline
    resource: /raw/11-pretrain-data-pipeline.md
    title: 11-pretrain-data-pipeline.md
---

# 正文抽取与质量过滤

清洗阶段夹在采集与去重之间，目标是把原始 HTML 变成可用段落：先做正文抽取，再做语言识别分流，最后用两层质量过滤把低质量文档挡在训练集之外[^pretrain-data-pipeline]。这一层做不好，后面的去重与配比再精细也补不回来。

# 现象

- 训练语料里残留导航、广告、模板与脚注，模型学到大量非主体文本[^pretrain-data-pipeline]。
- 语种比例失衡：没有语言标签就无法按目标语言比例筛选分流[^pretrain-data-pipeline]。
- 语料整体偏向百科腔，口语与长尾知识被过滤掉，这是过滤过严的典型后果[^pretrain-data-pipeline]。
- 文档过短、符号与数字占比过高、重复行或重复 n-gram 比例过高、命中垃圾词表、标点缺失等低质样本混入训练集[^pretrain-data-pipeline]。
- 困惑度异常高或异常低的文档未被剔除，成为噪声来源[^pretrain-data-pipeline]。

# 可能原因

- **正文抽取不彻底**：未使用 readability 类算法或专门的抽取库，模板与脚注未被剥离[^pretrain-data-pipeline]。
- **缺少语言识别**：未用 fastText、CLD3 一类轻量分类器给文档打语言标签，无法按目标语言比例分流[^pretrain-data-pipeline]。
- **启发式规则缺失或阈值不当**：文档长度、符号与数字占比、重复行与重复 n-gram 比例、垃圾词表命中、标点缺失这些便宜且有效的规则没有启用，或阈值定得过松/过严[^pretrain-data-pipeline]。
- **模型打分环节缺位**：没有训练「高质量 vs 低质量」二分类器（正例常取百科、书籍与精选网页），或未对全量打分后按分位截断[^pretrain-data-pipeline]。
- **困惑度筛选未做或判据单一**：只用一侧（过高或过低）判噪声，漏掉另一侧[^pretrain-data-pipeline]。
- **规则不可观测**：每条规则没有单独开关与产出率统计，无法定位是哪条规则在起作用[^pretrain-data-pipeline]。

# 排查入口

1. 先确认正文抽取效果：检查抽取后文本是否仍含导航、广告、模板与脚注[^pretrain-data-pipeline]。
2. 再确认语言识别与分流：文档是否都带语言标签，目标语言比例是否符合预期[^pretrain-data-pipeline]。
3. 检查启发式规则层：逐条核对文档长度、符号与数字占比、重复行与重复 n-gram 比例、垃圾词表、标点缺失这几类规则的开关与产出率[^pretrain-data-pipeline]。
4. 检查模型打分与困惑度层：二分类器的正例构成、分位截断位置，以及困惑度异常高/异常低两侧是否都被处理[^pretrain-data-pipeline]。
5. 任何阈值先在固定的小验证集上看困惑度与下游代理任务，再决定是否推广；原文未给出具体阈值数值[^pretrain-data-pipeline]。

相关页面：

- [预训练数据流水线：采集、清洗、去重、配比](../source/pretrain-data-pipeline.md)
- [采集来源与许可边界](../concept/data-collection-licensing.md)
- [数据集去重](../concept/dataset-deduplication.md)
- [数据流水线常见误区](../concept/data-pipeline-pitfalls.md)

[^pretrain-data-pipeline]: 11-pretrain-data-pipeline.md，「清洗：从 HTML 到可用段落」一节
