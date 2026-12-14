---
type: Source
title: 竞技场与 Elo/Bradley-Terry 排名（资料摘要）
description: 一份讲竞技场式人类偏好评测如何把成对投票聚合成 Elo/BT 分数榜，并讨论匿名投票偏差、置信区间、风格控制与榜单读法的资料。
tags:
  - 评测
  - 竞技场
  - Elo
  - Bradley-Terry
  - 人类偏好
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:20:11+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:11+08:00
x-wiki-brain-content-hash: sha256:59aa8fd866621c5a2b797de34dc58a2c5ac1809dbfcddf17b1a19fa157a1291e
sources:
  - id: eval-arena-elo
    resource: /raw/44-eval-arena-elo.md
    title: 44-eval-arena-elo.md
---

# 竞技场与 Elo/Bradley-Terry 排名（资料摘要）

## 资料信息

- 原始文件：`/raw/44-eval-arena-elo.md`[^eval-arena-elo]
- 作者、版本号、生效日期：原文未给出[^eval-arena-elo]
- 主题：竞技场（arena）类评测让用户在匿名的两个回答中选择更好的一个，再把海量成对比较聚合成一个分数榜；它针对的是开放式对话质量难以用题目和标准答案衡量的问题，用大规模人类偏好作为相对可信的替代信号[^eval-arena-elo]
- 核心立场：偏好本身受呈现方式影响，分数是「被投票时的相对位置」，不是绝对能力[^eval-arena-elo]

## 覆盖范围

**讲了什么**

- 从成对比较到分数：把每场投票看作一次伯努利试验，模型 A 胜过 B 的概率由两者实力差决定；Elo 是增量式更新，依赖更新顺序与 K 因子，结果不唯一；Bradley-Terry（BT）是全局最大似然拟合，对数据利用更充分并能给出标准误；实践中两者排名高度相关，BT 更适合离线分析、Elo 更适合实时展示，报告时应说明用哪种、是否加了正则或先验[^eval-arena-elo]
- 连通性前提：两种方法都隐含比较图要连通；若两个模型几乎没有直接对局，分数差完全靠传递推断、误差被放大，因此分数相近但从未对局的模型名次先后不应过度解读[^eval-arena-elo]
- 匿名投票带来的偏差：自选样本（投票者偏好不等于你的用户群）、提示分布（偏日常与创意写作，长尾专业任务少）、展示效应（Markdown 渲染、加粗、表格、表情、开头客套话）、平局处理（平局率高的模型分数被压缩）、投票噪声与刷票（需去重与异常检测）[^eval-arena-elo]
- 置信区间与排名稳定性：成对比较的有效样本量远小于投票数（原文举例：一个用户评十场，独立性不足）；常见做法是用 bootstrap 重采样计算置信区间并报告两模型分数差是否显著；区间大幅重叠时名次没有实际差别；新模型进入会同时抬升或压低旧模型分数；不同时间段数据分布不同，跨分布比较只能近似可比[^eval-arena-elo]
- 风格控制与去偏：长度是最强的混杂因素，常见处理是拟合长度效应项后在控制长度下比较，或直接按长度分层；格式控制要求两个回答受相同排版约束或在展示层统一渲染；平局率控制上，强制二选一会放大微小差异，允许「差不多」更接近真实满意度；更严格的做法是双盲、随机顺序、并对评委做质量加权[^eval-arena-elo]
- 榜单读法：先看投票总量与时间窗，再看是否有风格控制与置信区间，最后看题目是否覆盖自身场景；并给出四个自检问题——投票是否匿名、顺序是否随机、是否有去重与反刷票、分数是否带误差范围，四个都能答「是」才值得写进决策材料[^eval-arena-elo]
- 适用边界：若业务是结构化抽取、长文档问答或工具调用，竞技场排名几乎没有参考价值，它测的是闲聊偏好；对面向消费者的写作助手类产品，它是最贴近真实满意度的公开信号之一[^eval-arena-elo]

**没讲什么**

- 未给出任何具体分数、阈值、投票量级或时间窗数值[^eval-arena-elo]
- 未给出 Elo 的 K 因子取值、BT 正则化或先验的具体参数设置[^eval-arena-elo]
- 未给出结构化抽取、长文档问答、工具调用类评测的具体替代方案，只说明竞技场排名对这类业务参考价值低[^eval-arena-elo]
- 延伸阅读仅列出三篇文献标题（Chatbot Arena 平台论文、LLM-as-a-Judge with MT-Bench and Chatbot Arena、Length-Controlled AlpacaEval），未展开内容[^eval-arena-elo]

## 关联页面

- [竞技场 Elo/BT 排名](../concept/arena-elo-ranking.md)：本资料「从成对比较到分数」与「置信区间与排名稳定性」两节的概念化整理
- [竞技场偏好偏差](../concept/arena-preference-biases.md)：自选样本、提示分布、展示效应、平局处理、刷票五类偏差
- [评测到业务的映射](../concept/benchmark-to-business-mapping.md)：本资料关于「闲聊偏好」与结构化任务之间参考价值差异的判断
- [评测选型检查清单](../procedure/benchmark-selection-checklist.md)：四个自检问题可直接落成清单条目
- [评测基准分类](../concept/eval-benchmark-taxonomy.md)：竞技场式人类偏好评测在基准体系中的位置

[^eval-arena-elo]: 44-eval-arena-elo.md，《竞技场与 Elo/Bradley-Terry 排名》全文（含「从成对比较到分数」「匿名投票带来的偏差」「置信区间与排名稳定性」「风格控制与去偏」「怎么读一个竞技场榜单」「延伸阅读」各节）
