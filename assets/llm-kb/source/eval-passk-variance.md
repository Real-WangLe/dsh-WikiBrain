---
type: Source
title: pass@k、方差与置信区间（资料摘要）
description: 一份讲 pass@k 的无偏估计与成本、k 的选择、单次评测方差来源、Wilson 区间与配对比较，以及评测报告实践的资料。
tags:
  - 评测
  - pass@k
  - 置信区间
  - 方差
  - 基准测试
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:21:36+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:17+08:00
x-wiki-brain-content-hash: sha256:10053ee9472e21815ef584b6a2c6793bc312dceb99a2ec907df001c9db4a72e3
sources:
  - id: eval-passk-variance
    resource: /raw/45-eval-passk-variance.md
    title: 45-eval-passk-variance.md
---

# pass@k、方差与置信区间（资料摘要）

# 资料信息

- 原始资料：`/raw/45-eval-passk-variance.md`[^eval-passk-variance]
- 主题范围：pass@k 的定义与无偏估计、k 的选择、单次评测的方差来源、置信区间与显著性判断、评测报告实践[^eval-passk-variance]
- 版本、作者、生效日期：原文未给出[^eval-passk-variance]
- 文末延伸阅读列出三篇文献：Evaluating Large Language Models Trained on Code、SWE-bench、LiveCodeBench[^eval-passk-variance]

# 覆盖范围

## 讲了什么

**pass@k 的定位。** pass@k 回答的是「给模型 k 次机会，至少有一次通过就算成功」的概率，广泛用于代码生成、数学解题等有自动判分的任务。它缓解了单次采样的偶然性，但也带来新的误读：k 越大数字越好看，而不同论文的 k、温度、样本量常常不一致；再加上评测本身的方差，两个模型差几个百分点往往并不显著[^eval-passk-variance]。估计方法与成本权衡的展开见 [pass@k 的无偏估计](../concept/pass-at-k-estimation.md)。

**无偏估计与成本。** 直接采样 k 条看是否有一条通过，直觉上合理但方差大；常用做法是每题采样 n 条（n ≥ k），统计通过数 c，再用组合数公式估计「k 条里至少一条通过」的期望，这是无偏估计，比只跑 k 条更省样本。成本随 n 线性增长，而 k 增大带来的增益递减：很多任务上从 pass@1 到 pass@10 有明显提升，再往上主要反映「能不能碰巧撞对」，对产品意义不大。报告中必须写清 n、k、温度、top-p 与是否去重[^eval-passk-variance]。

**k 的选择：能力上限还是可用性。** pass@k 随 k 单调递增，因此不同论文报出的数字只有在 k 相同时才可比。做研究想刻画能力上界，可用较大的 k 观察模型是否能「偶尔做对」；做产品则更关心前几次交互内的成功率，pass@1 或「前三次内通过率」更贴近体验。一个常见的误用是把 pass@100 的高分当作产品可用性证据，实际用户往往只重试一两次。还要注意采样去重：同一题多次采样若高度相似（低温度），k 次机会的实际信息量远小于 k，此时 pass@k 会高估探索能力[^eval-passk-variance]。

**单次评测的方差来源。** 原文列出四类：样本量（几十道题的标准误可达几个百分点，几百道题才降到 1–2 个百分点量级）；采样温度（温度越高同一题结果越发散，pass@1 方差越大，贪心解码方差小但会低估生成能力）；题目难度分布（过难全错与过易全对都不提供信息，方差主要来自中间难度的题）；判分器（单元测试是否充分、答案抽取是否鲁棒，都会引入额外噪声）[^eval-passk-variance]。方差与区间的系统整理见 [评测方差与置信区间](../concept/eval-variance-confidence-intervals.md)。

**置信区间与显著性。** 比例型指标可用 Wilson 区间，它比正态近似更稳，尤其在接近 0 或 1 时。成对比较（同一批题上 A 与 B 的差异）应使用配对方法：按题计算差值再求均值与标准误，或用 bootstrap 重采样题目。忽略配对会高估不确定性，忽略题目层面的聚类则会低估不确定性。判断「B 比 A 好」的门槛不应是「分数更高」，而是「配对差的置信区间不含 0」。多模型、多基准同时比较时还要考虑多重比较，否则总会有偶然的「显著」[^eval-passk-variance]。

**报告实践。** 固定随机种子并在报告中写明；对关键结论至少用三个不同种子重复，报告均值与区间而不是单次最优；公开逐题原始结果（题目 ID、采样次数、通过数），让读者能自行重算；同时给出 pass@1 与 pass@k，并说明 k 的选择理由；跨论文比较时先对齐 n、k、温度与判分口径，对不齐就不要比[^eval-passk-variance]。

**给评审者的检查点。** 最省时间的检查是看「有没有报告样本量」：只给一个百分比、不给题目数量与重复次数的榜单，误差可能大到足以覆盖整个排名差异；宁可引用一个区间较宽但方法透明的结果，也不要引用一个精度假象的漂亮数字。原文最后提醒：pass@k 衡量的是探索能力上限，产品体验更接近 pass@1 或「前 k 次里用户会用哪一次」，两者的差距本身就是有价值的信息，值得单独报告[^eval-passk-variance]。

## 没讲什么

- 未给出组合数无偏估计公式的具体表达式，只说明「用组合数公式估计」[^eval-passk-variance]。
- 未给出 Wilson 区间与 bootstrap 的计算公式，也未给出重采样次数的建议值[^eval-passk-variance]。
- 未给出任何具体基准的题目数量、通过阈值或榜单数值；文中出现的百分点量级（几十题对应几个百分点、几百题对应 1–2 个百分点）只是方差量级的描述[^eval-passk-variance]。
- 未讨论污染（contamination）的检测方法，仅在延伸阅读中列出 LiveCodeBench 这一篇文献[^eval-passk-variance]。

## 与其他页面的关系

- 基准如何分类、各类基准的适用面：见 [评测基准分类](../concept/eval-benchmark-taxonomy.md)。
- 选基准时要逐项核对的条目：见 [基准选择检查清单](../procedure/benchmark-selection-checklist.md)。

[^eval-passk-variance]: 45-eval-passk-variance.md（/raw/45-eval-passk-variance.md）
