---
type: Concept
title: 证据冲突的组装期处理
description: 多段证据互相矛盾时应在组装阶段按版本与权威性排序、标注日期与来源等级，无法消解时显式声明冲突；该问题也是 RAG 四类核心失败中的上下文冲突。
tags:
  - 上下文工程
  - RAG
  - 证据冲突
  - 提示组装
  - 可信度
  - 失败模式
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:54:44+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:59:18+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:55:56+08:00
x-wiki-brain-content-hash: sha256:7432b63eb48f6c9295e626119bade83eb40c62d95ad9c028fa1673dedf4f9bef
sources:
  - id: rag-failure-modes
    resource: /raw/67-rag-failure-modes.md
    title: 67-rag-failure-modes.md
  - id: rag-context-eng
    resource: /raw/65-rag-context-engineering.md
    title: 65-rag-context-engineering.md
---

# 证据冲突的组装期处理

## 现象

多段证据互相矛盾在真实语料里是常态：旧版本文档、不同地区口径、草稿与正式稿并存[^rag-context-eng]。把冲突原样塞给模型，结果通常是随机挑一个或含糊折中[^rag-context-eng]。

典型表现是答案读起来四平八稳，却对同一问题给出模棱两可的表述，或者只引用了其中一段而完全忽略另一段。这类输出比明确说"资料有冲突"更不可信，因为读者无法判断模型依据的是哪一版[^rag-context-eng]。

在 RAG 失败模式的分类里，这一现象有固定名字：**上下文冲突**——召回的多段证据互相矛盾（旧版本文档、不同来源口径），模型随机选一个或强行折中，它与召回失败、排序失败、生成幻觉并列为四类核心失败[^rag-failure-modes]。需要与生成幻觉区分开：生成幻觉是证据齐全但模型外推、拼接或把相邻数字搞混；上下文冲突则是证据本身就不一致，模型无论怎么选都只能对一半[^rag-failure-modes]。

## 可能原因

- 组装阶段没有做版本与权威性排序，冲突证据以同等权重进入提示[^rag-context-eng]。
- 证据缺少日期与来源等级标注，模型无从判断哪一条更新、更权威[^rag-context-eng]。
- 提示里没有显式声明冲突，模型默认资料是一致的，于是自行"调和"[^rag-context-eng]。
- 噪声过多：塞入的证据段数越多，模型越倾向于折中与含糊，忠实度被主动拉低[^rag-context-eng]。
- 冲突证据虽然被召回，却排在很后面、被截断或淹没，模型只看到其中一方，问题被掩盖成"排序失败"[^rag-failure-modes]。

## 排查入口

1. 检查组装逻辑是否按版本与权威性对证据排序，并给每条证据标注日期与来源等级[^rag-context-eng]。
2. 冲突无法消解时，在提示里显式说明"以下资料存在冲突"，要求模型给出两种说法及各自依据——这比假装一致更可信[^rag-context-eng]。
3. 结合压缩与裁剪的判据"删掉之后答案是否还成立"，宁可少放两段高质量证据，也不要塞十段似是而非的内容[^rag-context-eng]。
4. 要求模型给出"哪一段支持了哪个结论"的对应关系，答案出错时才能快速定位是证据错还是推理错[^rag-context-eng]。
5. 给每段证据加编号与来源标签，并要求回答后标注引用了哪几段，让冲突处理结果可核查[^rag-context-eng]。
6. 按固定顺序定位层级：先看检索——把送给模型的上下文原样打印出来，人工判断答案在不在里面；不在就是检索问题，此时调提示词是白费功夫。再看提示——上下文里有答案但模型没用，检查证据是否被埋在中间、是否缺少"只依据以下资料回答"的约束、是否被历史对话或前一轮的错误结论带偏。最后看模型——换更强模型或降低温度是否有改善[^rag-failure-modes]。
7. 给每次回答记录四段快照：查询、召回列表、组装后的上下文、最终输出，保留可回放能力，排障时先复现再定位[^rag-failure-modes]。
8. 把高频失败样本沉淀进评测集，形成"线上失败、进集、修复、回归"的闭环，否则同类冲突会反复出现[^rag-failure-modes]。

相关页面：冲突处理属于上下文组装的一部分，预算与排序见[上下文工程的预算与顺序](../concept/context-engineering-budget-and-order.md)；让冲突可核查依赖锚点，见[引用锚点与可追溯性](../concept/citation-anchors-and-traceability.md)；噪声与折中属于常见失效模式，见[RAG 常见陷阱](../concept/rag-common-pitfalls.md)；本页结论出自[上下文工程：预算、顺序与压缩（资料）](../source/rag-context-engineering.md)与[RAG 常见失败模式与排查（资料）](../source/rag-failure-modes.md)；四类失败的完整分类见[RAG 失败模式与分层排查](../concept/rag-failure-modes-and-triage.md)，按层定位的操作步骤见[RAG 失败排查流程](../procedure/rag-failure-triage.md)。

[^rag-context-eng]: 65-rag-context-engineering.md，「证据冲突时」「压缩与裁剪」「位置效应」「引用与可追溯」各节
[^rag-failure-modes]: 67-rag-failure-modes.md，「四类核心失败」「排查顺序」「实践建议」各节
