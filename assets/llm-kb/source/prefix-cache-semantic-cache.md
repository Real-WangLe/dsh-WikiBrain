---
type: Source
title: 前缀缓存与语义缓存（资料摘要）
description: 一份讲 LLM 服务中前缀缓存与语义缓存的资料：块级哈希命中条件、多轮对话复用、语义缓存的相似性/一致性/权限风险、多租户边界与评测指标。
tags:
  - 缓存
  - 推理优化
  - 前缀缓存
  - 语义缓存
  - 多租户
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:07:38+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:49+08:00
x-wiki-brain-content-hash: sha256:a535f8d1a247e32f9cb568c19d954ff6af2e429709b62ffd96a7c56fe1a39637
sources:
  - id: infer-prefix-cache
    resource: /raw/38-infer-prefix-cache.md
    title: 38-infer-prefix-cache.md
---

# 前缀缓存与语义缓存（资料摘要）

# 资料信息

本页是对原始资料 `38-infer-prefix-cache.md` 的摘要与索引。原文未给出作者、版本号与生效日期[^infer-prefix-cache]。

原文的核心立场是：缓存是 LLM 服务里性价比最高的优化之一，它不改变模型、不损失精度，只是把「算过的东西别再算一遍」；但前缀缓存与语义缓存的性质完全不同——前者是确定性的、无损的、工程上安全的，后者是概率性的、有损的、需要谨慎设边界，把两者混为一谈是很多事故的起点[^infer-prefix-cache]。

# 覆盖范围

**讲了什么**

- 前缀缓存的命中机制：把请求 token 序列按固定大小分块（原文举例为常见 16 或 32 token），对每一块连同其前缀算哈希，建立「块哈希 → KV 物理块」的映射；新请求从头逐块查表，命中即复用已有 KV 块，从第一个未命中的块开始做 prefill[^infer-prefix-cache]。命中条件严格：必须从第一个 token 起完全一致，系统提示改一个字、工具定义顺序调换、模板里插入时间戳或随机 ID，都会让该位置之后的所有块失效[^infer-prefix-cache]。
- 前缀缓存的收益与代价：省掉被命中部分的 prefill 计算、首 token 延迟显著下降，并省掉这部分 KV 的重复占用、并发上限提升；但缓存本身占显存，命中率低时会挤占 KV 空间反而降低并发，因此开启缓存后必须重测容量[^infer-prefix-cache]。淘汰策略原文提到最近最少使用，或按「重算成本 × 命中频率」加权[^infer-prefix-cache]。详见 [前缀缓存](../concept/prefix-caching.md) 与 [KV 缓存容量规划](../procedure/kv-cache-capacity-planning.md)。
- 多轮对话的复用：第 n 轮的前缀等于前 n−1 轮全部内容加上新的用户消息，理想情况下每轮只需 prefill 新增的几十个 token；破坏结构的常见操作包括按 token 预算从中间裁剪历史、每轮重新摘要历史、把检索结果插在系统提示之后、在系统提示里写当前时间[^infer-prefix-cache]。工程建议是把稳定内容放最前、易变内容放最后，历史只追加不修改，需要裁剪时从尾部截断或改用「摘要 + 最近若干轮」并把摘要放在固定位置[^infer-prefix-cache]。
- 语义缓存的诱惑与三类风险：用嵌入向量检索历史问答，相似度超过阈值就直接返回旧答案、跳过模型调用；风险一是「相似不等于等价」（原文举例「怎么退款」与「怎么取消退款」、「甲方案多少钱」与「乙方案多少钱」），阈值调高则命中率低、调低则错误率上升，这个权衡没有普适解；风险二是一致性，知识库更新、价格调整、政策变化后旧答案变错，必须有有效期、按知识源打版本号、支持按主题批量失效；风险三是权限，语义缓存跨用户命中等于把别人的答案给了你[^infer-prefix-cache]。详见 [语义缓存](../concept/semantic-cache.md)。
- 边界与多租户：安全做法是把语义缓存限制在「低风险、高重复、答案与用户无关」的场景（公开产品文档问答、固定政策解释、常见错误码），涉及账户、订单、权限、时效性信息的一律绕过；缓存键必须包含租户标识与权限上下文，前缀缓存尤其如此，因为共享 KV 等价于共享上下文内容，多租户部署通常按安全域划分缓存池或在键里加租户前缀；计费口径（命中缓存是否计费、按什么单位计）也要提前定[^infer-prefix-cache]。落地检查项见 [缓存部署检查清单](../procedure/cache-deployment-checklist.md)。
- 评测：前缀缓存看命中率、节省的 prefill token 数、首 token 延迟的分位改善、开启后并发上限的变化；语义缓存看命中率、错误命中率、答案时效性（过期答案占比）、最坏情况下的错误代价，原文强调错误命中率比命中率重要得多[^infer-prefix-cache]。
- 常见误区：以为「命中率高就是好」（要按节省的算力加权看），以及以为「语义缓存可以替代检索」（它返回历史答案，不能反映新文档）[^infer-prefix-cache]。

**没讲什么**

- 原文未给出任何具体阈值数值（如语义缓存相似度阈值的推荐取值）、分块大小的选择依据、显存占用的量化模型或容量计算公式[^infer-prefix-cache]。
- 原文未给出具体实现、配置参数、厂商产品对比或压测数据；延伸阅读只列出 SGLang、Prompt Cache、PagedAttention、GPTCache 四项文献名称，未展开内容[^infer-prefix-cache]。
- 原文未涉及缓存与具体推理框架的集成方式、缓存持久化与跨实例共享的实现细节[^infer-prefix-cache]。

[^infer-prefix-cache]: 38-infer-prefix-cache.md（前缀缓存与语义缓存）
