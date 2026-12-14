---
type: Concept
title: 预训练数据采集与许可边界
description: 预训练语料的常见来源类型，以及为每条记录保留来源 URL、抓取时间与许可证标签的可追溯做法；补充合成数据带来的许可复杂化与生成模型、生成时间、提示模板版本、来源语料的追溯要求。
tags:
  - 预训练数据
  - 数据采集
  - 许可证
  - 元数据
  - 可追溯性
  - 合成数据
  - 合规
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:47:45+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:10:31+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:03+08:00
x-wiki-brain-content-hash: sha256:29837646b93fb25e17bbfc62cee80504cc3f0cf6bb51735f6a70bda70f1539f1
sources:
  - id: synth-data-repetition
    resource: /raw/17-pretrain-synthetic-data.md
    title: 17-pretrain-synthetic-data.md
  - id: pretrain-data-pipeline
    resource: /raw/11-pretrain-data-pipeline.md
    title: 11-pretrain-data-pipeline.md
---

# 预训练数据采集与许可边界

采集是预训练数据流水线的第一环，负责把海量原始文本收进来；它同时决定了模型「见过什么」的合法边界。原文强调，采集层的许可元数据一旦缺失，后面再精细的清洗也补不回来[^pretrain-data-pipeline]。

# 现象

常见来源大致分为几类：网页抓取（以 Common Crawl 为代表的大规模快照）、代码仓库与许可证文件、书籍与论文、百科与问答社区、多语语料[^pretrain-data-pipeline]。

这些来源的许可差异很大：网页内容受版权与站点条款约束，代码带有互不相同的开源许可证，书籍多为受限授权[^pretrain-data-pipeline]。因此同一批语料里往往混着许可条件完全不同的记录，若采集时没有逐条打标签，事后无法区分哪些能用、哪些只能内部实验。

当高质量人类语料接近枯竭时，合成数据成为继续扩张数据规模的主要手段，来源大致有四类：强模型生成（本质是蒸馏）、改写与回译、程序化构造（代码用执行结果验证、数学题用求解器校验、工具调用轨迹用环境回放）、自举式自我对话与自我批判[^synth-data-repetition]。合成数据把许可问题进一步复杂化：用某个模型生成的内容去训练另一个模型，可能触及原模型的服务条款；用受版权文本改写出的数据，其衍生性质也不清晰[^synth-data-repetition]。

# 可能原因

许可边界失控通常来自采集阶段的两个缺口：

- 只保留正文，不保留来源 URL 与抓取时间，导致记录无法回溯到原始站点与当时的条款版本[^pretrain-data-pipeline]。
- 不记录许可证标签，代码类语料尤其明显——不同仓库的开源许可证互不相同，混入后无法按许可再切分[^pretrain-data-pipeline]。

原文给出的通行做法是：为每条数据记录来源 URL、抓取时间与许可证标签，形成可追溯的元数据；许可不清的来源宁可不收，或只限内部实验[^pretrain-data-pipeline]。

合成数据则带来第三个缺口：只留下生成结果，不留下生成链条。工程上建议为每条合成数据记录生成模型、生成时间、提示模板版本与来源语料，形成可追溯链条；对外发布时明确标注合成比例。这既是合规要求，也是出问题时定位污染源的前提[^synth-data-repetition]。

# 排查入口

检查一条采集链路是否守住了许可边界，可以从元数据入手：

1. 抽查若干条记录，确认是否带有来源 URL、抓取时间与许可证标签三项字段[^pretrain-data-pipeline]。
2. 对许可标签缺失或标注为「不清」的记录，确认其去向：是未收录，还是被限制在内部实验范围内[^pretrain-data-pipeline]。
3. 把数据版本号写进训练配置，否则结果无法复现[^pretrain-data-pipeline]。
4. 对合成数据逐条确认是否记录了生成模型、生成时间、提示模板版本与来源语料四项信息[^synth-data-repetition]。
5. 对外发布的数据集确认是否明确标注了合成比例[^synth-data-repetition]。

采集完成后的下一步是正文抽取与质量过滤，见 [文本清洗与质量过滤](../concept/text-cleaning-quality-filtering.md)；整条流水线的阶段划分与各环节取舍，见 [预训练数据流水线：采集、清洗、去重、配比](../source/pretrain-data-pipeline.md)。合成数据的收益、自噬风险与重复训练的收益递减，见 [合成数据与数据重复：收益、风险与检测](../source/synthetic-data-repetition.md)；合成数据的定义与常见构造方式，见 [合成数据](../concept/synthetic-data.md)。

[^pretrain-data-pipeline]: 11-pretrain-data-pipeline.md，「采集：来源结构与许可边界」一节
[^synth-data-repetition]: 17-pretrain-synthetic-data.md，「合规与可追溯」一节
