---
type: Procedure
title: 前缀缓存与语义缓存上线检查清单
description: 上线缓存前按前缀缓存四项指标与语义缓存四项指标评估，并检查多租户缓存键、失效策略、计费口径与低风险场景边界。
tags:
  - 缓存
  - 上线检查
  - 推理服务
  - 多租户
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:07:38+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:05+08:00
x-wiki-brain-content-hash: sha256:4d39b33972c67afbf3da3a272b890a222a98f635830609ed080b874b1e684f32
sources:
  - id: infer-prefix-cache
    resource: /raw/38-infer-prefix-cache.md
    title: 38-infer-prefix-cache.md
---

# 前缀缓存与语义缓存上线检查清单

# 适用条件

本清单适用于在 LLM 推理服务上线两类缓存之前的评审：一类是确定性的、无损的[前缀缓存](../concept/prefix-caching.md)，一类是概率性的、有损的[语义缓存](../concept/semantic-cache.md)。原文强调两类缓存的「性格完全不同」，把它们混为一谈是很多事故的起点，因此检查项按类型分开执行[^infer-prefix-cache]。

开启任何缓存后都必须重测容量，容量评估方法见 [KV 缓存容量规划](../procedure/kv-cache-capacity-planning.md)；压测口径与指标解读见[推理服务压测常见陷阱](../concept/serving-benchmark-pitfalls.md)[^infer-prefix-cache]。

# 步骤

1. 确认缓存对象是稳定前缀：长系统提示、少样本示例、检索增强的固定指令段属于高价值缓存对象[^infer-prefix-cache]。
2. 按「稳定内容放最前、易变内容放最后」重排提示词：系统提示、工具定义、固定示例在前，用户输入、检索结果、时间戳在后[^infer-prefix-cache]。
3. 检查前缀完整性：命中要求从第一个 token 起完全一致；系统提示改一个字、工具定义顺序调换、模板里插入时间戳或随机 ID，都会让从该位置之后的所有块失效[^infer-prefix-cache]。
4. 检查多轮对话的历史处理：历史只追加不修改；需要裁剪时从尾部截断，或改用「摘要 + 最近若干轮」并把摘要放在固定位置；禁止从中间按 token 预算删历史、禁止每轮重新摘要历史、禁止把检索结果插在系统提示之后[^infer-prefix-cache]。
5. 确定淘汰策略：使用最近最少使用，或按「重算成本 × 命中频率」加权[^infer-prefix-cache]。
6. 重测容量与并发：缓存本身要占显存，命中率低时会挤占 KV 空间、反而降低并发，因此开启缓存后必须重测容量[^infer-prefix-cache]。
7. 采集前缀缓存四项指标：命中率、节省的 prefill token 数、首 token 延迟的分位改善、开启后并发上限的变化[^infer-prefix-cache]。
8. 划定语义缓存的适用边界：只用于「低风险、高重复、答案与用户无关」的场景，例如公开产品文档问答、固定政策解释、常见错误码；涉及账户、订单、权限、时效性信息的一律绕过[^infer-prefix-cache]。
9. 为语义缓存配置失效机制：设置有效期、按知识源打版本号、支持按主题批量失效，以应对知识库更新、价格调整、政策变化后旧答案变错的情况[^infer-prefix-cache]。
10. 检查缓存键：键必须包含租户标识与权限上下文；多租户部署按安全域划分缓存池，或直接在键里加租户前缀[^infer-prefix-cache]。
11. 提前确定计费口径：命中缓存是否计费、按什么单位计，否则既容易被刷，也容易在客户侧产生争议[^infer-prefix-cache]。
12. 采集语义缓存四项指标：命中率、错误命中率（人工抽检或与模型答案对比）、答案时效性（过期答案占比）、最坏情况下的错误代价[^infer-prefix-cache]。

# 注意

- 错误命中率比命中率重要得多：一个命中率看着不错的缓存，只要错误命中的那部分代价高，就比不用更糟[^infer-prefix-cache]。
- 不要以为「命中率高就是好」：命中低价值请求与命中高价值请求收益完全不同，要按节省的算力加权看[^infer-prefix-cache]。
- 不要以为「语义缓存可以替代检索」：它返回的是历史答案，不能反映新文档，混用会同时失去可追溯性和时效性[^infer-prefix-cache]。
- 「相似不等于等价」：语义缓存的相似度阈值调高则命中率低、调低则错误率上升，这个权衡没有普适解；原文未给出推荐阈值数值[^infer-prefix-cache]。
- 前缀缓存的分块大小原文只给出「常见 16 或 32 token」，未给出必须采用的默认值[^infer-prefix-cache]。
- 权限风险：语义缓存跨用户命中等于把别人的答案给了你，答案含个性化信息或内部数据时即为泄露；前缀缓存共享 KV 等价于共享上下文内容，跨租户共享同样是数据泄露[^infer-prefix-cache]。

[^infer-prefix-cache]: 38-infer-prefix-cache.md《前缀缓存与语义缓存》：前缀缓存命中原理与多轮复用、语义缓存风险与边界、多租户与计费、评测指标、常见误区各节。
