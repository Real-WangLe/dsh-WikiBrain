---
type: Procedure
title: RAG 切分与向量化落地检查清单
description: 从解析质量、切分规则版本化、chunk 元数据到 embedding 小规模召回测试与上线前人工抽检的检查清单。
tags:
  - RAG
  - 切分
  - embedding
  - 检索
  - 检查清单
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:49:54+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:39+08:00
x-wiki-brain-content-hash: sha256:662eaba81765769e34cc16f29b619428edf447375948ff94671af49a5a4f485e
sources:
  - id: rag-chunking-embedding
    resource: /raw/62-rag-chunking-embedding.md
    title: 62-rag-chunking-embedding.md
---

# RAG 切分与向量化落地检查清单

本页把切分（chunking）与向量化（embedding）两步的落地动作整理成可逐条勾选的清单。切分把长文档变成可检索的最小单元，向量化把文本映射成可比较的稠密向量；这两步最不性感，却最决定召回质量——切错了，后面的重排与大模型只能在错误的候选里挑选[^rag-chunking-embedding]。

# 适用条件

- 正在搭建或改造 RAG 检索管道，需要确定切分规则与 embedding 模型时使用。
- 检索召回明显不达标，需要判断问题出在解析、切分还是向量化环节时使用。
- 切分策略的细节对比见 [RAG 切分策略](../concept/rag-chunking-strategies.md)，模型对比见 [embedding 选型](../concept/embedding-selection.md)，归一化与相似度口径见 [embedding 归一化与相似度](../concept/embedding-similarity-normalization.md)。
- 本页只覆盖切分与向量化两步；整体落地流程的其他环节见 [RAG 落地实施检查清单](../procedure/rag-implementation-checklist.md)。

# 步骤

1. **先查解析，再谈切分。** 确认是否优先取 Markdown 或 HTML 等结构化源；确认标题层级与页码被保留；确认表格做了专门抽取而不是拍平。扫描件要先过 OCR，错误字符会直接变成检索噪声[^rag-chunking-embedding]。
2. **对解析结果做人工抽检。** 这一层的错误肉眼可辨，却是下游最难自动发现的，值得单独投入[^rag-chunking-embedding]。
3. **确定切分思路并写明兜底方案。** 在按结构切、按语义切、按固定窗口切之间选定主策略；缺省做法是「结构优先、窗口兜底」，再对超长章节单独处理[^rag-chunking-embedding]。
4. **确定 chunk 大小与重叠。** 常见量级是数百 token（中文上大约数百字），并保留一到两成重叠，防止答案正好被切在边界上；原文未给出更精确的 token 数值[^rag-chunking-embedding]。
5. **评估是否采用父子块（small-to-big）。** 用小块建索引做召回，命中后回溯到所属大块或整节送给模型，把检索精度与上下文完整性分开调；「句子建索引、段落送模型」是同理的变体[^rag-chunking-embedding]。
6. **按四个维度选 embedding 模型。** 语言（是否真正覆盖中文与多语言）、领域（通用模型在专业术语上是否退化）、维度（越高越贵，存储与检索成本近似线性上升）、部署（托管 API 还是本地推理）[^rag-chunking-embedding]。
7. **用自有查询做小规模召回测试。** 准备一百到两百条真实查询，比较 recall@k，而不是只看通用榜单；多语言场景要确认模型做过中文对齐，而不是只在英文语料上训练然后指望迁移[^rag-chunking-embedding]。
8. **统一向量口径。** 统一做 L2 归一化、再用内积索引；余弦相似度与内积在 L2 归一化之后等价，不归一化时内积会偏好模长大的向量[^rag-chunking-embedding]。
9. **核对查询侧与文档侧的一致性。** 确认两侧用同一模型，且指令前缀的加与不加保持一致；检索完全失效时先查这一条[^rag-chunking-embedding]。
10. **按模型文档决定是否做非对称处理。** 有些模型要求文档侧原样编码、查询侧加一句任务说明（例如「为这个问题检索相关段落」）；用与不用要按模型文档来[^rag-chunking-embedding]。
11. **把切分规则写进管道配置并纳入版本管理。** 保证可回滚；改切分必须重跑评测[^rag-chunking-embedding]。
12. **为每个 chunk 保留元数据。** 至少保留来源、标题路径、页码，后面的引用、过滤、权限控制全靠它[^rag-chunking-embedding]。
13. **上线前人工抽看 chunk。** 先人工抽看二十个 chunk，通常一眼就能看出问题[^rag-chunking-embedding]。

# 注意

- 切分质量很大程度上被解析预先决定：PDF 的双栏排版、页眉页脚、跨页表格转换后常出现语序错乱与表格塌陷[^rag-chunking-embedding]。
- 按语义切上限高，但成本与不稳定性也高，而且「语义边界」未必等于「检索边界」——一段话讲了两件事，未必该被拆开[^rag-chunking-embedding]。
- chunk 太小则单块缺少上下文，检索准但模型看不懂；太大则一块混多个主题、向量被平均掉，检索变糊[^rag-chunking-embedding]。
- 查询侧与文档侧用不同模型，或一边加了指令前缀一边没加，是常见的低级错误；混着试看起来是在调参，实际是在制造不稳定[^rag-chunking-embedding]。
- 选型不要只看通用榜单，用自有真实查询做小规模召回测试比看排行榜靠谱得多[^rag-chunking-embedding]。

[^rag-chunking-embedding]: 62-rag-chunking-embedding.md（切分与向量化：chunk 策略、embedding 选型）
