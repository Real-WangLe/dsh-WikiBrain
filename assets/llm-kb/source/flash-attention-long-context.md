---
type: Source
title: 长上下文：FlashAttention、分块与位置外推（资料摘要）
description: 一份讲长上下文三层问题（算得动、装得下、用得上）的资料：IO 瓶颈与 FlashAttention 分块重计算、推理显存构成与分块 prefill、位置外推与有效长度、迷失在中间及实践建议。
tags:
  - 长上下文
  - FlashAttention
  - KV cache
  - 位置外推
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:02:00+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:19+08:00
x-wiki-brain-content-hash: sha256:5a215040a4bbaecbc48a980a7d575fa8be1523d3257f6315646b47ae9bffa7a7
sources:
  - id: arch-long-context
    resource: /raw/08-arch-long-context.md
    title: 08-arch-long-context.md
---

# 长上下文：FlashAttention、分块与位置外推（资料摘要）

## 资料信息

- 原始文件：`/raw/08-arch-long-context.md`[^arch-long-context]
- 版本、作者、生效日期：原文未给出[^arch-long-context]
- 核心主张：所谓「支持 1M 上下文」至少包含三件独立的事——算力上算得动、显存上装得下、能力上真的用得上；三者都不能自动保证模型「记得住」，把三层拆开看才不会被窗口数字误导[^arch-long-context]

## 覆盖范围

**这份资料讲了什么**

- 复杂度与 IO 瓶颈：标准注意力要显式构造 n×n 的分数矩阵 S，计算量与 S 的显存都随 n² 增长；序列从 8K 拉到 128K，n² 项涨 256 倍。真正的瓶颈往往不是浮点运算而是显存带宽——注意力的每一步都要把大矩阵在 HBM 与片上 SRAM 之间搬运，搬运时间远超计算时间，因此优化目标是少读写而不是少做乘加。相关原理见 [自注意力](../concept/self-attention.md)[^arch-long-context]
- FlashAttention 的分块与重计算：核心是「分块 + 在线 softmax + 反向重计算」——把 Q、K、V 切成能放进片上 SRAM 的小块逐块累加输出；用运行最大值与运行和做在线 softmax；全程不把 n×n 的 S 写回 HBM，显存从 O(n²) 降到 O(n)；反向传播不保存 S 而用保存的统计量重算，以计算换显存。结果是精确计算而非近似，但它没有改变 O(n²) 的计算量本身。详见 [FlashAttention](../concept/flash-attention.md)[^arch-long-context]
- 长上下文推理的显存构成：KV cache 随「层数 × KV 头数 × 头维 × 序列长度 × 并发」线性增长，在解码阶段通常是最大项且随对话轮次持续累积；激活与中间张量在 prefill 阶段峰值很高，分块（chunked prefill）可以压平峰值，代价是首 token 延迟上升；此外还有注意力工作区与权重、框架开销等固定成本。按资料给出的公式代入，一个 70B 级（80 层左右）模型的单条 128K 请求就可能要几十 GiB，并发一上来就 OOM；工程上要么降并发，要么用量化 KV，要么靠前缀缓存复用。详见 [长上下文推理显存构成](../concept/long-context-serving-memory.md) 与 [KV cache](../concept/kv-cache.md)[^arch-long-context]
- 位置外推与训练长度：模型的位置编码是在训练长度范围内学到的，推理时超出该范围，旋转位置编码（RoPE）的相位会落到没见过的区间，注意力分布失真；位置插值、NTK 缩放、YaRN 等补救手段能让模型在更长输入上「不崩」，但通常需要少量长文继续训练才能恢复质量。详见 [长上下文扩展](../concept/long-context-extension.md)[^arch-long-context]
- 三个必须区分的数：训练长度（数据里真实出现的最长序列）、推理窗口配置（推理框架允许的最大 token 数）、有效上下文长度（模型在检索、多跳、长文摘要等任务上实际表现不退化的范围）；第三个往往最小，也最该被测量。详见 [有效上下文长度](../concept/effective-context-length.md)[^arch-long-context]
- 常见误解「窗口大 ≠ 记得住」：「迷失在中间」现象指关键信息放在长文开头或结尾时模型能找到，放在中段则召回率明显下降；即使窗口足够、位置编码也做了扩展，注意力仍会偏向首尾和显眼片段。相关的还有干扰项拉低精度、多跳推理比单点检索难得多、模型可能「假装读到」而编造细节。因此长上下文不能简单替代检索增强（RAG）：把整本手册塞进窗口既贵又未必准，先检索再精读往往更稳。详见 [迷失在中间](../concept/lost-in-the-middle.md)[^arch-long-context]
- 实践建议：先测有效长度再谈窗口（needle 类测试加上自己的真实长文任务，如合同条款定位、日志时间线、跨章节对比）；长文场景优先做「检索 + 精读」两级；服务侧用分块 prefill 控制峰值显存、用前缀缓存复用固定系统提示；关注尾延迟而非均值，因为长请求的 prefill 是尖峰，容易拖垮同批其他请求[^arch-long-context]
- 原文末尾附有延伸阅读清单：FlashAttention、FlashAttention-2、Lost in the Middle、YaRN、Ring Attention with Blockwise Transformers[^arch-long-context]

**这份资料没讲什么**

- 没有给出 FlashAttention 的实现代码、kernel 细节与实测吞吐/显存的具体 benchmark 数值[^arch-long-context]
- 没有给出位置插值、NTK 缩放、YaRN 各自的公式、缩放因子与超参配置，只指向「位置编码一篇」[^arch-long-context]
- 没有给出 KV cache 的完整计算公式本身，只说明按该公式代入 70B 级（80 层左右）模型估算单条 128K 请求的量级[^arch-long-context]
- 没有给出 RAG 系统的架构与选型建议，只给出「先检索再精读」的原则性结论[^arch-long-context]

[^arch-long-context]: 08-arch-long-context.md（长上下文：FlashAttention、分块与位置外推）
