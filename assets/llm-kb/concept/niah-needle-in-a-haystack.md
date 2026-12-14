---
type: Concept
title: 大海捞针（NIAH）：测什么与不测什么
description: 在长文某位置插入一句特定事实再要求模型原样找出，测的是单点精确检索与位置鲁棒性；不测多针冲突推理、跨段聚合、抗干扰、长文档结构理解与长输出连贯性，只能当下限检查。
tags:
  - 长上下文
  - 评测
  - NIAH
  - 检索
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:23:06+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:23+08:00
x-wiki-brain-content-hash: sha256:9dfdabae97aac94252126fc6eabc98130bcb174ac0327626d597b8391f81ae0c
sources:
  - id: eval-long-context
    resource: /raw/46-eval-long-context.md
    title: 46-eval-long-context.md
---

# 大海捞针（NIAH）：测什么与不测什么

# 现象

NIAH 的做法是：在长文本的某个位置插入一句特定事实（「针」），再要求模型在提问时把它原样找出来[^eval-long-context]。它构造简单、可自动化、易于跨模型对比，因此成为最广为人知的长上下文检验方法[^eval-long-context]。

它实际测到的只有两件事：单点精确检索，以及位置鲁棒性[^eval-long-context]。由于成本极低，NIAH 常被用来画「深度 × 长度」热力图——横轴是上下文长度，纵轴是「针」所在的相对位置；热力图能直观暴露中段空洞，但它仍然是单点检索[^eval-long-context]。

典型误读是把厂商宣称的「支持 128K 或更长」当成能力结论：能装进去和能用好是两件事[^eval-long-context]。

# 可能原因

NIAH 分数好看却在下游任务上失败，原因在于它明确不覆盖以下能力[^eval-long-context]：

- 多针冲突时的推理；
- 跨段落聚合；
- 忽略干扰信息的能力；
- 长文档的结构理解；
- 长输出的连贯性。

原文给出的判断是：一个模型可以 NIAH 全绿，却在需要综合十个段落的下游任务上失败[^eval-long-context]。因此 NIAH 应作为下限检查，而不是能力结论[^eval-long-context]。

另一个相关误区是把「检索」当成「理解」：很多长文档任务真正的难点不在找到那句话，而在判断哪几句话相关、彼此矛盾时采信哪一条[^eval-long-context]。

# 排查入口

当有人用 NIAH 分数论证长上下文能力时，按以下顺序补证据：

1. 换用更全面的合成基准。RULER 把长上下文评测拆成单针与多针检索、多跳追踪（变量在长文中被反复赋值，问最终值）、聚合（统计某类实体出现次数）与长文本问答，同时改变上下文长度与任务类型，能画出「长度 × 任务」的性能曲面，暴露有效上下文长度远小于标称值的情况[^eval-long-context]。参见 [有效上下文长度](../concept/effective-context-length.md)。
2. 补真实任务基准。LongBench 一类基准收集真实长文档任务（摘要、问答、代码补全），更贴近应用但更难控制变量；合成任务定位机制瓶颈，真实任务估计落地表现，两者互补[^eval-long-context]。
3. 检查位置效应。开头和结尾的信息更容易被利用，中段最容易被忽略，即 [lost in the middle](../concept/lost-in-the-middle.md)；标称上下文越长，中段可靠召回越差[^eval-long-context]。
4. 自建业务评测。从真实文档取长度分布（中位数与高分位），按真实长度而非最大长度设计用例；设计单点抽取、跨段整合、拒答（答案不在文中，应明确说不知道）三类题；同一问题分别把关键段落放在前、中、后三段观察分数差异；代码库任务测跨文件调用链定位与修改后是否破坏其它文件；并记录 token 用量与延迟[^eval-long-context]。
5. 规范表述。稳妥的说法是「在某个长度以内、在某类任务上表现如何」，而不是笼统的「支持多长」[^eval-long-context]。

资料出处与完整上下文见 [长上下文评测：NIAH、RULER 与真实任务](../source/eval-long-context.md)。

[^eval-long-context]: 46-eval-long-context.md，《长上下文评测：NIAH、RULER 与真实任务》
