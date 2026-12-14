---
type: Concept
title: 长上下文外推：位置插值、NTK-aware 缩放与 YaRN
description: RoPE 频率基底决定「多远算远」，超出训练长度的位置会落到没见过的相位区间；PI 整体压缩位置、NTK-aware 按频率分层缩放、YaRN 分段处理并修正注意力温度，三者都属训练后再扩展；补充只改位置编码而不做长序列数据训练的效果边界，以及算力、显存、能力三层拆解与有效上下文长度的测量。
tags:
  - 位置编码
  - RoPE
  - 长上下文
  - 外推
  - YaRN
  - 预训练
  - 长度课程
  - 序列并行
  - FlashAttention
  - IO 瓶颈
  - KV cache
  - 有效上下文长度
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:51:51+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:14:48+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:02:00+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:09+08:00
  - by: human:reviewer
    at: 2026-12-14T13:56:50+08:00
x-wiki-brain-content-hash: sha256:ec20898a525638a5c3d30bdeed1ea4683ffc7784bcd7ef708a1592a5c1020969
sources:
  - id: arch-long-context
    resource: /raw/08-arch-long-context.md
    title: 08-arch-long-context.md
  - id: long-context-pretrain
    resource: /raw/19-pretrain-long-context-training.md
    title: 19-pretrain-long-context-training.md
  - id: arch-position-encoding
    resource: /raw/05-arch-position-encoding.md
    title: 05-arch-position-encoding.md
---

# 长上下文外推：位置插值、NTK-aware 缩放与 YaRN

## 现象

- 训练长度固定时，超出训练长度的位置会落到模型没见过的相位区间，注意力分数失真，长文表现出现断崖式下降[^arch-position-encoding]。
- 典型表现是「外推不崩但不好用」：模型在 128K 输入上不报错、困惑度也还行，但在中段检索一个事实可能完全失败[^arch-position-encoding]。
- 另一种表现是「模型突然变笨」：换框架后 RoPE 缩放参数没被读到，位置就算错了[^arch-position-encoding]。
- 标称支持超长上下文的模型，实际有效长度常远小于宣传值；差别往往不在位置编码本身，而在预训练阶段的数据与课程设计[^long-context-pretrain]。
- 只改位置编码而不做长序列数据训练，通常得到的是「能塞进去但用不好」的效果[^long-context-pretrain]。
- 「支持 1M 上下文」这类宣传语至少包含三件独立的事：算力上算得动、显存上装得下、能力上真的用得上；FlashAttention 解决第一件与第二件的一部分，位置外推解决第三件的一部分，三者都不能自动保证模型「记得住」[^arch-long-context]。
- 训练长度、推理窗口配置、有效上下文长度是三个不同的数：训练长度是数据里真实出现的最长序列，窗口配置是推理框架允许的最大 token 数，有效长度是模型在检索、多跳、长文摘要等任务上实际表现不退化的范围；第三个往往最小，也最该被测量，见 [有效上下文长度](../concept/effective-context-length.md)[^arch-long-context]。
- 「迷失在中间」是已被反复观察到的现象：关键信息放在长文开头或结尾，模型能找到；放在中段，召回率明显下降；即使窗口足够、位置编码也做了扩展，注意力仍会偏向首尾和显眼片段，见 [迷失在中间](../concept/lost-in-the-middle.md)[^arch-long-context]。

## 可能原因

- 根因在频率设计：RoPE 的频率基底（base，常见取 10000）决定了「多远算远」，训练长度之外的位置相位是训练时没见过的[^arch-position-encoding]。
- 位置插值（Position Interpolation, PI）：把超长位置按比例压缩回训练范围内，等价于降低旋转速度；需要少量继续训练来适配[^arch-position-encoding]。
- NTK-aware 缩放：不整体压缩位置，而是按频率分层调整——高频（短波长）维度基本不缩、保留原分辨率，低频（长波长）维度按比例内插压缩，既把超长位置拉回训练分布，又避免破坏高频承载的局部信息[^arch-position-encoding]。
- YaRN：在 NTK 思路基础上分段处理不同频率，并对注意力 logits 做温度修正，以补偿长度增加后注意力分布变平的问题；通常配合少量长文数据继续训练[^arch-position-encoding]。
- 需要强调的是，这三类方法都属于「训练后再扩展」，能让模型在更长输入上不至于崩掉，但不等于获得了等量的有效能力[^arch-position-encoding]。
- 训练长度与推理长度不匹配也是常见原因：用 8K 训练的模型硬拉到 128K，即使做了插值，效果通常也远不如在长文上继续训练过的模型[^arch-position-encoding]。
- 位置编码只影响 q·k 这一步，与 [KV cache](../concept/kv-cache.md) 正交：缓存里存的是已经乘过旋转的 k，位置信息已经烧进数值里；前缀位置固定时缓存可复用，一旦插入或移动位置，缓存就失效[^arch-position-encoding]。
- 位置编码本身不能随便换：换 RoPE base 或缩放方式都需要继续训练适配，直接改配置只会让模型失效[^arch-position-encoding]。
- 数据侧：按原生长度分布采样时，绝大多数样本落在几千 token 以内，长序列 batch 会严重不足；需要专门构造长文档数据，见 [长上下文数据](../concept/long-context-data.md)[^long-context-pretrain]。
- 课程侧：主流做法是分阶段加长，绝大部分 token 用 4K–8K 训练，最后百分之十到二十的阶段把长度升到目标值（如 32K、128K），同时把学习率降下来，见 [长度课程](../concept/length-curriculum.md)[^long-context-pretrain]。
- 并行与显存：长序列训练通常把张量并行与序列并行结合；Ring Attention 让各卡持有 KV 的一个分块、沿环依次传递块做注意力计算，DeepSpeed-Ulysses 则用 all-to-all 把序列维与头维互换。不做优化时注意力中间矩阵随长度平方增长，FlashAttention 一类 IO 感知实现把显存降到线性，但计算量仍是平方级，预算要按序列长度的平方重新估[^long-context-pretrain]。
- 位置编码调整只是其中一环：RoPE 超出训练长度后外推能力有限，常见手段是调整基频（base）、NTK 感知缩放、分频插值等；这些手段需要与长序列数据训练配合[^long-context-pretrain]。
- 复杂度层面：标准注意力要显式构造 n×n 的分数矩阵 S，计算量随 n² 增长，S 的显存也随 n² 增长；序列从 8K 拉到 128K，n² 项涨 256 倍，显存直接爆掉[^arch-long-context]。
- 真正的瓶颈往往不是浮点运算，而是显存带宽：GPU 算力增长快于带宽增长，注意力每一步都要把大矩阵在 HBM 与片上 SRAM 之间搬来搬去，搬运时间远超计算时间，这就是 IO 瓶颈——优化目标不是少做乘加，而是少读写[^arch-long-context]。
- FlashAttention 用「分块 + 在线 softmax + 反向重计算」绕开这一点：把 Q、K、V 切成能放进片上 SRAM 的小块逐块累加，用运行最大值与运行和边算边修正，全程不把 n×n 的 S 写回 HBM，显存从 O(n²) 降到 O(n)；反向传播不保存 S 而是用保存的统计量重算，用计算换显存。它是精确计算而非近似，但没有改变 O(n²) 的计算量本身，机制细节见 [FlashAttention 与长上下文（原始资料摘要）](../source/flash-attention-long-context.md)[^arch-long-context]。
- 长上下文推理的显存由几块组成，量级差别很大：KV cache 随「层数 × KV 头数 × 头维 × 序列长度 × 并发」线性增长，解码阶段通常是最大项，且随对话轮次持续累积；激活与中间张量在 prefill 阶段一次性处理整段输入，峰值很高，分块（chunked prefill）可以把它压平，代价是首 token 延迟上升；此外还有注意力工作区与权重、框架开销[^arch-long-context]。
- 所以「窗口 128K」在实际服务里常被 KV cache 卡住：一个 70B 级（80 层左右）模型的单条 128K 请求就可能要几十 GiB，并发一上来就 OOM；工程上要么降并发，要么用量化 KV，要么靠前缀缓存复用[^arch-long-context]。
- 能力层面还有独立原因：长文里的干扰项会拉低精度；多跳推理要求模型在多个片段间建立联系，比单点检索难得多；模型可能「假装读到」而编造细节。因此长上下文不能简单替代检索增强（RAG）——把整本手册塞进窗口，既贵又未必准[^arch-long-context]。

## 排查入口

1. 先确认位置编码的基本机制与频率设计，见 [位置编码](../concept/position-encoding.md)。
2. 再核对缓存侧的影响：位置变动会让前缀缓存失效，见 [KV cache](../concept/kv-cache.md)。
3. 原始资料的完整表述见 [位置编码（原始资料摘要）](../source/position-encoding.md)。
4. 按流程逐项核对配置与评估方式，见 [长上下文外推检查清单](../procedure/long-context-extension-checklist.md)。
5. 选型判断：若只是把已有模型稍微延长（比如从 8K 到 32K），PI 或 NTK 缩放加少量继续训练是成本最低的路径；若要稳定支持很长上下文，需要在预训练阶段就采用较长序列，并在后训练加入长文数据[^arch-position-encoding]。
6. 评估一律以任务指标为准，必须用检索类任务（needle-in-a-haystack 及其变体），不能只看困惑度[^arch-position-encoding]。
7. 先看数据与课程：长文档打包（packing）时要保留文档边界，用 attention mask 或重置位置编码避免跨文档污染；拼接相关文档时关键是「相关」，无关内容硬拼只会让模型学会忽略远距离信息，见 [长上下文数据](../concept/long-context-data.md)[^long-context-pretrain]。
8. 再核对长度课程与并行方案，见 [长度课程](../concept/length-curriculum.md)[^long-context-pretrain]。
9. 验证有效长度不能只看「大海捞针」：它如今容易饱和，应加入多跳检索、聚合统计、长文档问答与摘要、代码仓库级跨文件补全，并固定位置分布覆盖开头、中间、结尾；判断标准建议用「性能随长度衰减到某一阈值（如相对短上下文下降不超过几个百分点）时的最大长度」作为有效长度，而不是看标称长度上是否还能输出通顺文本[^long-context-pretrain]。
10. 原始资料的完整表述见 [长上下文预训练（原始资料摘要）](../source/long-context-pretraining.md)[^long-context-pretrain]。
11. 先测有效长度，再谈窗口：用 needle 类测试加上自己的真实长文任务（合同条款定位、日志时间线、跨章节对比）各测一遍，三个长度概念的区别见 [有效上下文长度](../concept/effective-context-length.md)[^arch-long-context]。
12. 中段召回下降时不要先怀疑位置编码：先按 [迷失在中间](../concept/lost-in-the-middle.md) 检查信息位置分布与干扰项密度[^arch-long-context]。
13. 长文场景优先做「检索 + 精读」两级，而不是无脑塞满窗口[^arch-long-context]。
14. 服务侧用分块 prefill 控制峰值显存，用前缀缓存复用固定系统提示；关注尾延迟而非均值，长请求的 prefill 是尖峰，容易拖垮同批其他请求[^arch-long-context]。
15. 需要判断「跑不动」还是「用不好」时，先分清算力、显存、能力三层：算力与显存侧看 FlashAttention 与 KV cache，能力侧看位置外推与有效长度，见 [FlashAttention 与长上下文（原始资料摘要）](../source/flash-attention-long-context.md)[^arch-long-context]。

[^arch-position-encoding]: 05-arch-position-encoding.md，《位置编码：从正弦编码到 RoPE / YaRN》——「频率设计与长上下文外推」「与注意力分数的关系」「常见坑」「实践建议」各节。
[^long-context-pretrain]: 19-pretrain-long-context-training.md，《长上下文预训练：数据配比与并行策略》——「数据从哪来」「序列并行与长序列显存」「长度课程」「如何验证有效长度」各节。
[^arch-long-context]: 08-arch-long-context.md，《长上下文：FlashAttention、分块与位置外推》——「复杂度与 IO 瓶颈」「FlashAttention 的分块与重计算」「长上下文的显存构成」「位置外推与训练长度」「常见误解：窗口大 ≠ 记得住」「实践建议」各节。
