# 长上下文预训练：数据配比与并行策略

把上下文从 4K 扩到 128K 甚至更长，不是改一个参数那么简单：需要匹配长度的训练数据、能承受长序列的并行方案，以及一套验证「标称长度是否真的可用」的评测。很多模型号称支持超长上下文，实际有效长度远小于宣传值，差别往往就出在预训练阶段的数据与课程设计上。

## 数据从哪来

天然长文档是主力：书籍与长篇小说、论文与技术手册、法律法规、代码仓库（跨文件、跨模块，天然带长距离依赖）。但即便语料总量足够，按原生长度分布采样时，绝大多数样本都落在几千 token 以内，长序列 batch 会严重不足。

常见做法有三：一是长文档打包（packing）时保留文档边界，用 attention mask 或重置位置编码避免跨文档污染；二是拼接相关文档，例如把同一仓库的多个文件按依赖顺序拼起来、把同一主题的多轮对话串起来；三是代码与结构化数据合成，用工具生成带长引用的问答对。关键是「相关」，无关内容硬拼只会让模型学会忽略远距离信息——这与训练目标背道而驰。

## 序列并行与长序列显存

标准做法是把张量并行与序列并行结合。序列并行（sequence parallel）在 LayerNorm、Dropout 等处沿序列维切分，而注意力本身仍需要整段序列，于是有了两类方案：Ring Attention 让各卡持有 KV 的一个分块，沿环依次传递块做注意力计算，通信与计算重叠；DeepSpeed-Ulysses 则用 all-to-all 把序列维与头维互换，使每个注意力头看到完整序列。

长序列的显存压力主要在注意力：不做优化时中间矩阵随长度平方增长；FlashAttention 一类 IO 感知实现把显存降到线性，但计算量仍是平方级。因此长上下文训练通常是「显存能省、算力省不了」，预算要按序列长度的平方重新估。

## 长度课程

主流做法是分阶段加长：绝大部分 token 用 4K–8K 训练，最后百分之十到二十的阶段把长度升到目标值（如 32K、128K），同时把学习率降下来。这样既避免全程长序列的高昂算力，又让模型在收尾时适应长距离依赖。

位置编码需要相应调整：旋转位置编码（Rotary Position Embedding, RoPE）在超出训练长度后外推能力有限，常见手段是调整基频（base）、或用 NTK 感知缩放、分频插值等方法扩展。只改位置编码而不做长序列数据训练，通常得到的是「能塞进去但用不好」的效果。

## 如何验证有效长度

最经典的探针是「大海捞针」：在一段长文本中插入一句特定事实，让模型检索。这个测试如今容易饱和，不能作为唯一依据。更可信的评测应包含：多跳检索（需要串联多处信息）、聚合统计（如「统计全文出现的所有日期」）、长文档问答与摘要、以及代码仓库级的跨文件补全。评测时要固定位置分布（开头、中间、结尾都要覆盖），因为不少模型存在明显的「中间遗忘」。

判断标准建议用「性能随长度衰减到某一阈值（如相对短上下文下降不超过几个百分点）时的最大长度」作为有效长度，而不是看它在标称长度上是否还能输出通顺文本。

## 延伸阅读

- Ring Attention with Blockwise Transformers for Near-Infinite Context
- DeepSpeed Ulysses: System Optimizations for Enabling Training of Extreme Long Sequence Transformer Models
- FlashAttention: Fast and Memory-Efficient Exact Attention with IO-Awareness
- Lost in the Middle: How Language Models Use Long Contexts（长上下文的位置偏差）
- RULER: What's the Real Context Size of Your Long-Context Language Models? — 长上下文能力的综合评测基准
