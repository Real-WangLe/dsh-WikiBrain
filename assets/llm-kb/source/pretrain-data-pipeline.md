---
type: Source
title: 预训练数据流水线：采集、清洗、去重、配比（资料摘要）
description: 一份讲预训练数据从原始文本到可训练 token 序列的流水线综述，覆盖采集许可、正文抽取与质量过滤、去重与去污染、配比与退火及常见误区。
tags:
  - 预训练数据
  - 数据清洗
  - 去重
  - 数据配比
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:47:45+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:30+08:00
x-wiki-brain-content-hash: sha256:1effc49d7ccd7fe99b6b2dfaa13161b3d976967587939c2e7231fd87da1df930
sources:
  - id: pretrain-data-pipeline
    resource: /raw/11-pretrain-data-pipeline.md
    title: 11-pretrain-data-pipeline.md
---

# 预训练数据流水线：采集、清洗、去重、配比（资料摘要）

# 资料信息

- 资料文件：`/raw/11-pretrain-data-pipeline.md`，标题《预训练数据流水线：采集、清洗、去重、配比》[^pretrain-data-pipeline]
- 性质：面向预训练数据工程的综述，按阶段串讲从海量原始文本到可训练 token 序列的处理链路[^pretrain-data-pipeline]
- 作者、版本号、生效日期：原文未给出[^pretrain-data-pipeline]
- 定位：资料强调数据流水线决定模型「见过什么」，在算力之外常常是同等规模模型能力差异的主要来源；同一套架构与相近算力，换一套数据配方最终效果可能差出一档，因此数据工程值得单独当成一门学问[^pretrain-data-pipeline]

# 覆盖范围

**讲了什么**

- 阶段划分：采集、正文抽取、质量过滤、去重、去污染、配比与打包[^pretrain-data-pipeline]
- 采集与许可边界：网页抓取（以 Common Crawl 为代表的大规模快照）、代码仓库与许可证文件、书籍与论文、百科与问答社区、多语语料；通行做法是为每条记录保留来源 URL、抓取时间与许可证标签，许可不清的来源宁可不收或只限内部实验[^pretrain-data-pipeline] → 详见 [数据采集与许可边界](../concept/data-collection-licensing.md)
- 清洗：先做正文抽取（readability 类算法或专门抽取库），再用 fastText、CLD3 一类轻量分类器做语言识别与分流；质量过滤分启发式规则与模型打分两层，另有基于小型语言模型困惑度的筛选做法[^pretrain-data-pipeline] → 详见 [文本清洗与质量过滤](../concept/text-cleaning-quality-filtering.md)
- 去重：精确去重用 URL 归一化与文档哈希，近似去重常用 MinHash 加 LSH 以 n-gram 集合的 Jaccard 相似度判定，或用后缀数组找长公共子串；段落级去重往往比文档级更有效[^pretrain-data-pipeline] → 详见 [数据集去重](../concept/dataset-deduplication.md)
- 去污染：从训练集中移除与评测集重叠的样本，常用 n-gram 重叠检测，命中阈值即剔除或屏蔽；不做这一步评测分数会被系统性高估且难以事后发现[^pretrain-data-pipeline] → 详见 [评测集去污染](../concept/benchmark-decontamination.md)
- 配比与课程：配比指各领域（网页、代码、数学、多语、书籍）的采样权重，常见做法是用小规模代理模型做配比搜索（例如 DoReMi 一类方法）再迁移到大模型；课程更多体现在训练末期，把学习率衰减到接近零的同时调高高质量语料权重，即退火（annealing）阶段[^pretrain-data-pipeline] → 详见 [数据配比与退火](../concept/data-mixture-and-annealing.md)
- 取舍与常见误区：清洗并非越狠越好、只做文档级去重会漏掉跨文档模板化重复、配比一次定死不做小规模消融；实践建议是每条规则可单独开关并统计产出率、阈值先在固定小验证集上看困惑度与下游代理任务、把数据版本号写进训练配置[^pretrain-data-pipeline] → 详见 [数据流水线常见误区](../concept/data-pipeline-pitfalls.md)
- 延伸阅读：资料只列出文献名，未展开其结论——Common Crawl 官方文档、C4（出自 T5 论文的清洗网页语料）、The Pile（800GB 多样化语料）、CCNet（基于语言模型困惑度的网页语料清洗）、DoReMi（用代理模型搜索领域配比）[^pretrain-data-pipeline]

**没讲什么**

- 具体阈值与参数：相似度阈值、n-gram 长度、困惑度分位截断点、各领域权重数值，原文均未给出[^pretrain-data-pipeline]
- 各阶段的产出率、语料规模统计与代码实现细节，原文未给出[^pretrain-data-pipeline]
- 未涉及具体模型规模、训练算力配置与评测基准清单[^pretrain-data-pipeline]

**本资料在知识库中的位置**：作为 [预训练数据流水线排查主线](../overview/pretraining-data-pipeline.md) 的资料来源页，向上支撑各阶段概念页。

[^pretrain-data-pipeline]: 11-pretrain-data-pipeline.md（预训练数据流水线：采集、清洗、去重、配比）全文
