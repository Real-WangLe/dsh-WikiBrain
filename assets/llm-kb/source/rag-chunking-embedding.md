---
type: Source
title: 切分与向量化：chunk 策略与 embedding 选型（资料摘要）
description: 一份讲 RAG 切分与向量化的资料：三种切分思路、解析对切分质量的影响、chunk 大小重叠与父子块、embedding 四维选型、归一化与相似度一致性，以及落地检查建议。
tags:
  - RAG
  - 切分
  - 向量化
  - embedding
  - 检索质量
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:49:54+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:53+08:00
x-wiki-brain-content-hash: sha256:1423880659222d676195bbcc16a6e4f3765292ffbbd24a70292ef02c5b98eb88
sources:
  - id: rag-chunking-embedding
    resource: /raw/62-rag-chunking-embedding.md
    title: 62-rag-chunking-embedding.md
---

# 切分与向量化：chunk 策略与 embedding 选型（资料摘要）

# 资料信息

- 原始文件：`/raw/62-rag-chunking-embedding.md`，标题《切分与向量化：chunk 策略、embedding 选型》[^rag-chunking-embedding]
- 主题：检索增强生成（Retrieval-Augmented Generation, RAG）中的切分（chunking）与向量化（embedding）两步[^rag-chunking-embedding]
- 作者、版本号、生效日期：原文未给出[^rag-chunking-embedding]
- 资料定位：把切分与向量化称为 RAG 里「最不性感、却最决定召回质量」的部分——切错了，后面的重排与大模型只能在错误的候选里挑选，再贵的模型也补不回来[^rag-chunking-embedding]

# 覆盖范围

## 讲了什么

**三种切分思路。** 按结构切（标题层级、段落、列表、表格边界），对技术文档、法规、说明书最有效，因为作者已用结构表达语义单元，缺点是原始文件结构不规范时会退化成逐行切；按语义切（相邻句子相似度或模型判断主题边界），上限高但成本与不稳定性也高，且「语义边界」未必等于「检索边界」；按固定窗口切（字符或 token 数硬切），实现最简单、最可预测，是所有方案的兜底。缺省做法是「结构优先、窗口兜底」，再对超长章节单独处理[^rag-chunking-embedding]。详见 [切分策略](../concept/rag-chunking-strategies.md)。

**解析是切分之前的一步。** 切分质量很大程度上被解析预先决定：PDF 的双栏排版、页眉页脚、跨页表格转换后常出现语序错乱与表格塌陷，扫描件还要先过 OCR，错误字符会直接变成检索噪声。因此值得在解析上单独投入：优先取 Markdown 或 HTML 等结构化源，保留标题层级与页码，对表格做专门抽取而不是拍平；解析结果要能人工抽检，因为这一层错误肉眼可辨，却是下游最难自动发现的[^rag-chunking-embedding]。

**大小、重叠与父子块。** chunk 太小则单块缺少上下文，检索准但模型看不懂；太大则一块混多个主题，向量被平均掉，检索变糊。常见量级是数百 token（中文上大约数百字），并保留一到两成重叠，防止答案正好被切在边界上。更稳的模式是父子块（small-to-big）：用小块建索引做召回，命中后回溯到所属大块或整节送给模型，使检索精度与上下文完整性可以分开调；同理还有「句子建索引、段落送模型」的变体[^rag-chunking-embedding]。

**embedding 选型的四个维度。** 语言（是否真正覆盖中文与多语言）、领域（通用模型在专业术语上是否退化）、维度（越高越贵，存储与检索成本近似线性上升）、部署（托管 API 还是本地推理）。选型不要只看通用榜单，应用自己的一百到两百条真实查询做小规模召回测试、比较 recall@k；多语言场景要确认模型做过中文对齐，而不是只在英文语料上训练然后指望迁移[^rag-chunking-embedding]。详见 [embedding 选型](../concept/embedding-selection.md)。

**归一化与相似度一致性。** 余弦相似度（cosine）与内积（dot product）在向量 L2 归一化之后等价；不归一化时内积会偏好模长大的向量，工程上统一做 L2 归一化再用内积索引最省心。常见低级错误是查询侧与文档侧用了不同模型，或一边加了指令前缀一边没加——检索完全失效时先查这一条。有些模型要求非对称处理：文档侧原样编码、查询侧加一句任务说明（例如「为这个问题检索相关段落」），用与不用要按模型文档来，混着试实际是在制造不稳定[^rag-chunking-embedding]。详见 [归一化与相似度一致性](../concept/embedding-similarity-normalization.md)。

**实践建议。** 把切分规则写进管道配置并纳入版本管理以保证可回滚；改切分必须重跑评测；每个 chunk 都要保留来源、标题路径、页码等元数据，后面的引用、过滤、权限控制全靠它；切分上线前先人工抽看二十个 chunk，通常一眼就能看出问题[^rag-chunking-embedding]。可操作条目见 [切分与向量化落地检查](../procedure/rag-chunking-embedding-checklist.md)，这两步在整条管道中的位置见 [RAG 管道与各阶段](../concept/rag-pipeline-and-stages.md)。

## 没讲什么

- 未给出具体的 token 数阈值、重叠比例上限或 recall@k 的合格线，只给出「数百 token」「一到两成重叠」「一百到两百条真实查询」「二十个 chunk」这类量级性表述[^rag-chunking-embedding]
- 未给出任何具体 embedding 模型名称、维度数值或供应商对比结果[^rag-chunking-embedding]
- 未涉及重排（rerank）、索引结构选型与评测集构建的细节，仅提及「后面的重排与大模型」[^rag-chunking-embedding]
- 延伸阅读仅列标题，未给出链接与结论：Dense X Retrieval、MTEB、BEIR、Contextual Retrieval（Anthropic 工程博客）[^rag-chunking-embedding]

[^rag-chunking-embedding]: 62-rag-chunking-embedding.md《切分与向量化：chunk 策略、embedding 选型》全文
