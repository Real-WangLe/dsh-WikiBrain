---
type: Concept
title: RAG 切分策略：结构、语义与固定窗口
description: 按结构、语义与固定窗口三种切分思路，以及解析质量、chunk 大小重叠与父子块对召回的影响。
tags:
  - RAG
  - 切分
  - chunk
  - 检索召回
  - embedding
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:49:54+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:46+08:00
x-wiki-brain-content-hash: sha256:178d2ae8945fe58126239a6bcd96ca7a3634990ace7d676f9eeec25519c84528
sources:
  - id: rag-chunking-embedding
    resource: /raw/62-rag-chunking-embedding.md
    title: 62-rag-chunking-embedding.md
---

# RAG 切分策略：结构、语义与固定窗口

切分（chunking）把长文档变成可检索的最小单元，向量化（embedding）把文本映射成可比较的稠密向量。这两步是检索增强生成（Retrieval-Augmented Generation, RAG）里最不性感、却最决定召回质量的部分：切错了，后面的重排与大模型都只能在错误的候选里挑选，再贵的模型也补不回来[^rag-chunking-embedding]。

## 现象

- 检索到的候选块“看着沾边”，但送进模型后答非所问：候选集本身已经错了，重排与大模型无法补救[^rag-chunking-embedding]。
- 块太小：单块缺少上下文，检索准但模型看不懂；块太大：一块里混了多个主题，向量被平均掉，检索变糊[^rag-chunking-embedding]。
- 检索完全失效、几乎召回不到相关内容：常见低级原因是查询侧与文档侧用了不同模型，或一边加了指令前缀一边没加[^rag-chunking-embedding]。
- 中文或多语言查询效果明显差于英文：模型可能只在英文语料上训练，未做过中文对齐[^rag-chunking-embedding]。

## 可能原因

### 切分思路选错

原文给出三种切分思路[^rag-chunking-embedding]：

1. **按结构切**：利用标题层级、段落、列表、表格边界。对技术文档、法规、说明书最有效，因为作者已经用结构表达了语义单元；缺点是原始文件结构不规范时会退化成逐行切。
2. **按语义切**：用相邻句子的相似度或模型判断主题边界。上限高，但成本与不稳定性也高，而且“语义边界”未必等于“检索边界”——一段话讲了两件事，未必该被拆开。
3. **按固定窗口切**：按字符或 token 数硬切。实现最简单、最可预测，是所有方案的兜底。

缺省做法是“结构优先、窗口兜底”，再对超长章节单独处理[^rag-chunking-embedding]。

### 解析质量预先决定了切分质量

切分质量很大程度上被“解析”预先决定。PDF 的双栏排版、页眉页脚、跨页表格，转换后常出现语序错乱与表格塌陷；扫描件还要先过 OCR，错误字符会直接变成检索噪声[^rag-chunking-embedding]。因此值得在解析上单独投入：优先取 Markdown 或 HTML 等结构化源；保留标题层级与页码；对表格做专门抽取而不是拍平；解析结果要能人工抽检，因为这一层的错误肉眼可辨，却是下游最难自动发现的[^rag-chunking-embedding]。

### chunk 大小与重叠设置不当

常见量级是数百 token，中文上大约数百字，并保留一到两成重叠，防止答案正好被切在边界上[^rag-chunking-embedding]。更稳的模式是父子块（small-to-big）：用小块建索引做召回，命中后回溯到它所属的大块或整节送给模型，这样检索精度与上下文完整性可以分开调；同理还有“句子建索引、段落送模型”的变体[^rag-chunking-embedding]。

### embedding 选型与相似度计算

选型看四个维度：语言（是否真正覆盖中文与多语言）、领域（通用模型在专业术语上是否退化）、维度（越高越贵，存储与检索成本近似线性上升）、部署（托管 API 还是本地推理）[^rag-chunking-embedding]。选型不要只看通用榜单，应用自己的一百到两百条真实查询做小规模召回测试，比较 recall@k[^rag-chunking-embedding]。

相似度方面：余弦相似度（cosine）与内积（dot product）在向量 L2 归一化之后是等价的；不归一化时，内积会偏好模长大的向量。工程上统一做 L2 归一化、再用内积索引，是最省心的做法[^rag-chunking-embedding]。有些模型要求非对称处理：文档侧原样编码，查询侧加一句任务说明（例如“为这个问题检索相关段落”），用与不用要按模型文档来，混着试看起来是在调参，实际是在制造不稳定[^rag-chunking-embedding]。

## 排查入口

- 先确认问题出在管道哪一段（解析、切分、向量化、检索、重排）：见 [RAG 管道与各阶段](../concept/rag-pipeline-and-stages.md)。
- 逐项核对切分与向量化的配置项：见 [RAG 切分与向量化检查清单](../procedure/rag-chunking-embedding-checklist.md)。
- 对照其他常见失效模式，避免只盯切分一个变量：见 [RAG 常见陷阱](../concept/rag-common-pitfalls.md)。
- 原文出处与完整论述：见 [切分与向量化：chunk 策略、embedding 选型](../source/rag-chunking-embedding.md)。

落地时的三条硬要求：把切分规则写进管道配置并纳入版本管理，保证可回滚；改切分必须重跑评测；每个 chunk 都要保留来源、标题路径、页码等元数据，后面的引用、过滤、权限控制全靠它[^rag-chunking-embedding]。切分上线前先人工抽看二十个 chunk，通常一眼就能看出问题[^rag-chunking-embedding]。

[^rag-chunking-embedding]: 62-rag-chunking-embedding.md，《切分与向量化：chunk 策略、embedding 选型》
