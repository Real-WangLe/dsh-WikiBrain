---
type: Concept
title: 语义缓存（Semantic Cache）
description: 用嵌入向量检索历史问答、相似度超过阈值就直接返回旧答案的缓存方式；风险在相似不等于等价、知识更新后一致性失效与跨用户权限泄露。
tags:
  - 缓存
  - 语义缓存
  - 推理服务
  - 多租户
  - 一致性
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:07:38+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:58:16+08:00
x-wiki-brain-content-hash: sha256:7b18d56642320d3967a25c4cdcd8a9b36692230f076f2a5793ac24d1ee6dc984
sources:
  - id: infer-prefix-cache
    resource: /raw/38-infer-prefix-cache.md
    title: 38-infer-prefix-cache.md
---

# 语义缓存（Semantic Cache）

语义缓存（semantic cache）用嵌入向量检索历史问答：新问题与某个旧问题相似度超过阈值，就直接返回旧答案，跳过模型调用[^infer-prefix-cache]。它对高频重复咨询确实有效，能把成本和延迟压到接近零[^infer-prefix-cache]。但它与确定性的 [前缀缓存（Prefix Caching）](../concept/prefix-caching.md) 性格完全不同——语义缓存是概率性的、有损的、需要谨慎设边界，把两者混为一谈是很多事故的起点[^infer-prefix-cache]。

# 现象

- 请求不再必然经过模型：相似度命中即返回历史答案，表现为成本与延迟骤降[^infer-prefix-cache]。
- 命中率与错误率此消彼长：阈值调高则命中率低，调低则错误率上升，这个权衡没有普适解；原文未给出具体阈值数值[^infer-prefix-cache]。
- 答案「看起来对但已经过时」：知识库更新、价格调整、政策变化后，旧答案变成错的，而缓存里的向量依旧「很像」[^infer-prefix-cache]。
- 跨用户命中：语义缓存跨用户命中，等于把别人的答案给了你；若答案含个性化信息或内部数据，即为泄露[^infer-prefix-cache]。

# 可能原因

**相似不等于等价。** 「怎么退款」与「怎么取消退款」在向量空间里非常接近，答案却相反；「甲方案多少钱」与「乙方案多少钱」只差一个实体[^infer-prefix-cache]。

**一致性失效。** 知识源变更后缓存未随之失效；必须有有效期、按知识源打版本号、支持按主题批量失效[^infer-prefix-cache]。

**权限越界。** 缓存键未包含租户标识与权限上下文，导致跨租户或跨权限命中[^infer-prefix-cache]。

**边界设错。** 把语义缓存用在账户、订单、权限、时效性信息等场景；安全做法是把它限制在「低风险、高重复、答案与用户无关」的场景，如公开产品文档问答、固定政策解释、常见错误码，涉及上述敏感信息的一律绕过[^infer-prefix-cache]。

**计费口径未定。** 命中缓存是否计费、按什么单位计若未提前约定，既容易被刷，也容易在客户侧产生争议[^infer-prefix-cache]。

**误用为检索替代品。** 语义缓存返回的是历史答案，不能反映新文档；与检索混用会同时失去可追溯性和时效性[^infer-prefix-cache]。

# 排查入口

1. 先看评测四项：命中率、错误命中率（人工抽检或与模型答案对比）、答案时效性（过期答案占比）、最坏情况下的错误代价；错误命中率比命中率重要得多——一个命中率看着不错的缓存，只要错误命中的那部分代价高，就比不用更糟[^infer-prefix-cache]。
2. 检查缓存键是否包含租户标识与权限上下文；多租户部署通常按安全域划分缓存池，或直接在键里加租户前缀[^infer-prefix-cache]。
3. 检查失效机制：是否有有效期、是否按知识源打版本号、能否按主题批量失效[^infer-prefix-cache]。
4. 检查收益口径：命中低价值请求与命中高价值请求收益完全不同，要按节省的算力加权看，不能只看命中率[^infer-prefix-cache]。
5. 部署与上线核对项见 [缓存部署检查清单](../procedure/cache-deployment-checklist.md)。

[^infer-prefix-cache]: 38-infer-prefix-cache.md，《前缀缓存与语义缓存》「语义缓存的诱惑与风险」「边界与多租户」「评测」「常见误区」各节。
