---
type: Concept
title: 评测基准的分类与读法：题面来源、判分方式、分数聚合
description: 读懂一个基准先看题目从哪来、答案怎么判、分数怎么聚合三件事，再按知识类、推理与竞赛数学、代码与工程分类理解能力切面；补充竞技场式人类偏好榜作为独立类别，以及 pass@k 这类聚合口径与评测方差对分数可比性的影响。
tags:
  - 评测
  - 基准
  - 模型选型
  - 刷榜
  - 竞技场
  - 人类偏好
  - pass@k
  - 置信区间
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:14:44+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:20:11+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:21:36+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:55:52+08:00
x-wiki-brain-content-hash: sha256:68afec6a5a59c65a593de7fe9b1615a33ecf3ae925505300d28e4c8156add52e
sources:
  - id: eval-passk-variance
    resource: /raw/45-eval-passk-variance.md
    title: 45-eval-passk-variance.md
  - id: eval-arena-elo
    resource: /raw/44-eval-arena-elo.md
    title: 44-eval-arena-elo.md
  - id: eval-benchmarks
    resource: /raw/41-eval-benchmarks.md
    title: 41-eval-benchmarks.md
---

# 评测基准的分类与读法：题面来源、判分方式、分数聚合

## 现象

评测基准（benchmark）是把模型能力压缩成可比较数字的常用手段；没有统一题面和判分规则时，「哪个模型更强」只能靠印象[^eval-benchmarks]。

基准失效的典型表象有三种：

- **区分度消失**：当头部模型之间的差距缩到几个百分点、不同实验室报告的分数又互相交叉时，基准的区分度基本消失，排名的意义退化为「是否合格」[^eval-benchmarks]。
- **同名不同版**：同一名字下的不同版本不可直接比较，例如 MMLU 与 MMLU-Pro 就不是一回事[^eval-benchmarks]。
- **同名不同 k**：pass@k 随 k 单调递增，不同论文报出的数字只有在 k 相同时才可比；k 越大数字越好看，而各家的 k、温度、样本量常常不一致[^eval-passk-variance]。

竞技场类榜单还有自己的失效表象：分数相近但从未直接对局的模型，名次先后被过度解读；不同时间段的投票集中在不同代际的模型上，放在同一张榜里本质是跨分布比较，分数只能近似可比[^eval-arena-elo]。

## 可能原因

分数不可比，根子在每个基准对三件事的选择不同：题目从哪来（人工编写、考试改编、真实仓库抓取）、答案怎么判（精确匹配、单测、评委打分）、分数怎么聚合（平均、加权、分档）。这三件事决定了它能回答什么问题，也决定了它会被怎样刷高[^eval-benchmarks]。

按「测什么」可以把主流基准分成三类：

- **知识类（MMLU 及其变体）**：MMLU（Massive Multitask Language Understanding）用四选一多选题覆盖数十个学科，从基础数学到法律、医学，长期是最常被引用的通用知识基准；它测的是广而浅的学科知识与基本推断，题型单一、答案封闭，因此高分不等于会使用知识。为对抗饱和，出现了 MMLU-Pro（选项更多、需要多步推理）以及医学、法律、金融等领域版本[^eval-benchmarks]。
- **推理与竞赛数学（GPQA、AIME、MATH）**：GPQA（Graduate-Level Google-Proof Q&A）由研究生水平的理科难题构成，设计目标是「即使允许检索也不易答对」，因此更接近专家推理而非记忆；AIME 是美国高中数学竞赛，答案是整数、可机判、噪声小；MATH 覆盖更系统的竞赛数学，要求写出中间步骤。这类基准对提示格式极其敏感：是否要求思维链、是否只抽取最终答案、允许多少次采样，都会显著改变分数[^eval-benchmarks]。
- **代码与工程（HumanEval、MBPP、SWE-bench、LiveCodeBench）**：HumanEval 与 MBPP 是函数级代码生成，题面短、单文件、带单元测试，已接近饱和，主要作为入门门槛；SWE-bench 把真实仓库的 issue 与测试当作任务，要求模型在代码库中定位、修改并使测试通过，更接近工程实践，其 Verified 子集经人工筛除不可复现的题目；LiveCodeBench 使用持续新增的竞赛题并按发布时间切分，用来降低训练数据覆盖题面的风险[^eval-benchmarks]。

分数被刷高的常见手段包括：针对题面格式调提示、在训练中混入同分布数据、挑选对自己有利的采样口径、只报告最优子集。识别方法是看评测是否公开了提示模板、采样参数、判分脚本与原始输出，缺任何一项都应打折看待[^eval-benchmarks]。

此外，公开基准和业务场景之间至少有三处错位：任务分布不同（基准题面短、边界清晰，业务输入长而脏）、评价标准不同（基准有唯一答案，业务常是「可接受」）、失败代价不同（基准错一题扣一分，业务错一次可能不可用）[^eval-benchmarks]。

### 分数聚合口径：pass@k 与采样预算

pass@k 回答的是「给模型 k 次机会，至少有一次通过就算成功」的概率，广泛用于代码生成、数学解题等有自动判分的任务；它缓解了单次采样的偶然性，但也带来新的误读：k 越大数字越好看，而不同论文的 k、温度、样本量常常不一致[^eval-passk-variance]。

- **无偏估计与成本**：直接采样 k 条、看是否有一条通过，直觉上合理但方差大；常用做法是每题采样 n 条（n ≥ k），统计通过数 c，再用组合数公式估计「k 条里至少一条通过」的期望，这是无偏估计，比只跑 k 条更省样本。成本随 n 线性增长，而 k 增大带来的增益递减：很多任务上从 pass@1 到 pass@10 有明显提升，再往上主要反映「能不能碰巧撞对」，对产品意义不大[^eval-passk-variance]。
- **k 的选择**：做研究想刻画能力上界，可用较大的 k 观察模型是否能「偶尔做对」；做产品则更关心前几次交互内的成功率，pass@1 或「前三次内通过率」更贴近体验。把 pass@100 的高分当作产品可用性证据是常见误用，实际用户往往只重试一两次[^eval-passk-variance]。
- **采样去重**：同一题多次采样若高度相似（低温度），k 次机会的实际信息量远小于 k，此时 pass@k 会高估探索能力[^eval-passk-variance]。
- **报告要求**：必须写清 n、k、温度、top-p 与是否去重；跨论文比较时先对齐这些口径，对不齐就不要比[^eval-passk-variance]。

聚合口径的推导与成本权衡见 [pass@k 的无偏估计与成本](../concept/pass-at-k-estimation.md)，方差与显著性判断见 [评测方差与置信区间](../concept/eval-variance-confidence-intervals.md)。

### 第四类：竞技场式人类偏好榜

竞技场（arena）类评测不设标准答案：让用户在匿名的两个回答中选择更好的一个，再把海量成对比较聚合成一个分数榜。它解决的问题是开放式对话质量难以用题目和标准答案衡量，而大规模人类偏好是相对可信的替代信号；代价是偏好本身受呈现方式影响，分数是「被投票时的相对位置」，不是绝对能力[^eval-arena-elo]。因此它应当作为独立类别看待，而不是前三类的补充：它测的是开放式对话偏好，对结构化抽取、长文档问答与工具调用几乎没有参考价值[^eval-arena-elo]。

它的「分数聚合」环节比前三类复杂，读榜时要先分清用的是哪种聚合方式：

- **Elo**：增量式更新，每场根据预期胜率与实际结果的差调整分数，实现简单、可在线更新，但依赖更新顺序与 K 因子，结果不是唯一的[^eval-arena-elo]。
- **Bradley-Terry（BT）**：全局拟合，假设 A 胜 B 的概率与两者强度之比相关，用最大似然估计所有模型的强度参数，对数据利用更充分，也能给出标准误[^eval-arena-elo]。

实践中两者排名高度相关：BT 更适合离线分析，Elo 更适合实时展示；报告时应说明用哪种、是否加了正则或先验[^eval-arena-elo]。两种方法都隐含一个前提——比较图要是连通的；若某两个模型之间几乎没有直接对局，它们的分数差完全靠传递推断，误差会被放大[^eval-arena-elo]。

### 竞技场榜单的偏差来源

偏好分数被扭曲的原因与「刷榜」不同，主要来自投票机制本身[^eval-arena-elo]：

- **自选样本**：投票者自愿参与，其偏好不等于你的用户群。
- **提示分布**：用户随手输入的问题偏日常与创意写作，长尾专业任务少。
- **展示效应**：Markdown 渲染、加粗、表格、表情、开头一句客套话都会影响选择。
- **平局处理**：允许平局时，平局率高的模型分数会被压缩；强制二选一会放大微小差异。
- **投票噪声与刷票**：单个用户大量投票、脚本投票会扭曲结果，需要去重与异常检测。
- **长度混杂**：更长的回答普遍更受欢迎，常见处理是拟合长度效应项后在控制长度下比较，或直接按长度分层。

成对比较的有效样本量远小于投票数：一个用户评十场，独立性不足。常见做法是用 bootstrap 重采样计算每个模型分数的置信区间，并报告「两模型分数差是否显著」；当两个模型的区间大幅重叠时，「第三名」与「第五名」没有实际差别[^eval-arena-elo]。

## 排查入口

按下面的顺序读一个基准，可以避免把「评测配置的差异」当成「模型能力的差异」：

1. **先看题面来源与判分方式**，判断它测的能力切面是否与你的任务同构；数据污染与去污染问题见 [基准数据污染与去污染](../concept/benchmark-decontamination.md)。
2. **再看分数口径与版本**：zero-shot 还是 few-shot、是否允许工具与检索、pass@1 还是多次采样投票、答案抽取规则是什么；确认是原始集还是 Verified/Pro 等变体，以及基准发布时间与模型训练截止时间的关系。三点都对齐后再比较分数，否则只是在比较评测配置[^eval-benchmarks]。
3. **核对样本量与区间**：只给一个百分比、不给题目数量与重复次数的榜单，误差可能大到足以覆盖整个排名差异；比例型指标可用 Wilson 区间，成对比较应按题计算差值再求均值与标准误，或用 bootstrap 重采样题目，判断「B 比 A 好」的门槛是配对差的置信区间不含 0，而不是分数更高[^eval-passk-variance]。方法细节见 [评测方差与置信区间](../concept/eval-variance-confidence-intervals.md)。
4. **抽样读题**：随机抽十来题读一遍，判断它测的题型是否与你的任务同构[^eval-benchmarks]。
5. **做相关性检查**：把你在自建用例上的排名与公开基准排名并排比较，如果两者顺序差异很大，说明基准与你的任务不同构，那它只能用来排除明显短板，不能用来挑冠军[^eval-benchmarks]。
6. **落到选型动作**：先用公开基准排除明显不合格的候选，再用几十到上百条自建真实用例做终选；把「基准分数」当作筛选条件而不是优化目标，团队就不会为了排名去牺牲真实体验[^eval-benchmarks]。

如果候选材料里出现竞技场榜单，按另一条路径读：先看投票总量与时间窗，再看是否有风格控制与置信区间，最后看题目是否覆盖你的场景；判断一个榜单是否值得引用，可以问四个问题——投票是匿名的吗？顺序是随机的吗？有去重与反刷票吗？分数带误差范围吗？四个都能答「是」才值得写进决策材料，任何一个含糊都只能当作风向标[^eval-arena-elo]。榜单应看趋势与分档（第一梯队、第二梯队），而不是执着于名次[^eval-arena-elo]。

相关页面：

- [基准数据污染与去污染](../concept/benchmark-decontamination.md)
- [中期训练阶段评测的局限](../concept/midtraining-evaluation-limits.md)
- [基准选型检查清单](../procedure/benchmark-selection-checklist.md)
- [pass@k 的无偏估计与成本](../concept/pass-at-k-estimation.md)
- [评测方差与置信区间](../concept/eval-variance-confidence-intervals.md)
- [主流评测基准：MMLU、GPQA、AIME、SWE-bench 等](../source/eval-benchmarks.md)
- [竞技场与 Elo/Bradley-Terry 排名](../source/eval-arena-elo.md)
- [pass@k、方差与置信区间（资料摘要）](../source/eval-passk-variance.md)
- [Elo 与 Bradley-Terry 排名](../concept/arena-elo-ranking.md)
- [竞技场投票的偏好偏差](../concept/arena-preference-biases.md)
- [基准到业务的映射](../concept/benchmark-to-business-mapping.md)

[^eval-benchmarks]: 41-eval-benchmarks.md —《主流评测基准：MMLU、GPQA、AIME、SWE-bench 等》
[^eval-arena-elo]: 44-eval-arena-elo.md —《竞技场与 Elo/Bradley-Terry 排名》
[^eval-passk-variance]: 45-eval-passk-variance.md —《pass@k、方差与置信区间》
