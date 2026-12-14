---
type: Concept
title: pass@k 的无偏估计与 k 的选择
description: pass@k 的定义、每题采样 n≥k 条并用组合数公式做无偏估计、成本随 n 线性增长而 k 增大收益递减，以及报告需写清 n、k、温度、top-p 与是否去重。
tags:
  - 评测
  - pass@k
  - 采样
  - 指标口径
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:21:36+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:39+08:00
x-wiki-brain-content-hash: sha256:860d688ac81bcee1240ebffd8ccb1a848d02e9f07dc372c3b4cfc1f898f573c6
sources:
  - id: eval-passk-variance
    resource: /raw/45-eval-passk-variance.md
    title: 45-eval-passk-variance.md
---

# pass@k 的无偏估计与 k 的选择

## 现象

pass@k 回答的是「给模型 k 次机会，至少有一次通过就算成功」的概率，广泛用于代码生成、数学解题等有自动判分的任务[^eval-passk-variance]。它缓解了单次采样的偶然性，但也带来新的误读：k 越大数字越好看，而不同论文的 k、温度、样本量常常不一致[^eval-passk-variance]。由于 pass@k 随 k 单调递增，不同论文报出的数字只有在 k 相同时才可比[^eval-passk-variance]。

一个常见的误用是把 pass@100 的高分当作产品可用性证据，而实际用户往往只重试一两次[^eval-passk-variance]。

## 可能原因

### 估计方式与成本

直接采样 k 条、看是否有一条通过，直觉上合理但方差大。常用做法是每题采样 n 条（n ≥ k），统计通过数 c，再用组合数公式估计「k 条里至少一条通过」的期望——这是无偏估计，比只跑 k 条更省样本[^eval-passk-variance]。原文未给出组合数公式的具体表达式。

成本随 n 线性增长，而 k 增大带来的增益递减：很多任务上从 pass@1 到 pass@10 有明显提升，再往上主要反映「能不能碰巧撞对」，对产品意义不大[^eval-passk-variance]。

### 采样去重

同一题多次采样若高度相似（低温度），k 次机会的实际信息量远小于 k，此时 pass@k 会高估探索能力[^eval-passk-variance]。

### 方差来源

- 样本量：几十道题的标准误可达几个百分点，几百道题才降到 1–2 个百分点量级[^eval-passk-variance]。
- 采样温度：温度越高，同一题的结果越发散，pass@1 方差越大；贪心解码方差小，但会低估模型的生成能力[^eval-passk-variance]。
- 题目难度分布：过难（全错）与过易（全对）都不提供信息，方差主要来自中间难度的题[^eval-passk-variance]。
- 判分器：单元测试是否充分、答案抽取是否鲁棒，都会引入额外噪声[^eval-passk-variance]。

### k 的选择

选择 k 应看场景：做研究想刻画能力上界，可用较大的 k 观察模型是否能「偶尔做对」；做产品则更关心前几次交互内的成功率，pass@1 或「前三次内通过率」更贴近体验[^eval-passk-variance]。pass@k 衡量的是探索能力上限，产品体验更接近 pass@1，两者的差距本身就是有价值的信息，值得单独报告[^eval-passk-variance]。

## 排查入口

1. 报告是否写清 n、k、温度、top-p 与是否去重[^eval-passk-variance]。
2. 是否同时给出 pass@1 与 pass@k，并说明 k 的选择理由；跨论文比较时先对齐 n、k、温度与判分口径，对不齐就不要比[^eval-passk-variance]。
3. 是否固定随机种子并在报告中写明；对关键结论至少用三个不同种子重复，报告均值与区间而不是单次最优[^eval-passk-variance]。
4. 是否公开逐题原始结果（题目 ID、采样次数、通过数），让读者能自行重算[^eval-passk-variance]。
5. 最省时间的检查是看「有没有报告样本量」：只给一个百分比、不给题目数量与重复次数的榜单，误差可能大到足以覆盖整个排名差异[^eval-passk-variance]。
6. 显著性判断与区间方法（Wilson 区间、配对比较、bootstrap、多重比较）见 [评测方差与置信区间](../concept/eval-variance-confidence-intervals.md)；基准挑选见 [基准选择检查清单](../procedure/benchmark-selection-checklist.md)；基准分类见 [评测基准分类](../concept/eval-benchmark-taxonomy.md)；本页内容主要依据 [45-eval-passk-variance.md](../source/eval-passk-variance.md)。

[^eval-passk-variance]: 45-eval-passk-variance.md，《pass@k、方差与置信区间》
