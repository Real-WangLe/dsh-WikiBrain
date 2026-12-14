---
type: Concept
title: 评测集去污染（Decontamination）
description: 从训练集中移除与评测集重叠的样本，常用 n-gram 重叠检测，避免评测分数被系统性高估；本页补充污染三条来源（预训练语料、后训练间接泄漏、公开答案与格式泄漏）、n-gram/向量近似/扰动变体三类检测、私有留出集与动态生成等缓解，以及污染不均匀对排名的影响。
tags:
  - 数据工程
  - 预训练数据
  - 评测
  - 去污染
  - 合成数据
  - 指令数据
  - 评测基准
  - 污染检测
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:47:45+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:46:23+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:14:44+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:16:37+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:01+08:00
  - by: human:reviewer
    at: 2026-12-14T13:55:18+08:00
x-wiki-brain-content-hash: sha256:b07511867df6a477940fc3cc57ee94db40443bd3206ee324c2bfea6ddf7a3ae0
sources:
  - id: eval-contamination
    resource: /raw/42-eval-contamination.md
    title: 42-eval-contamination.md
  - id: eval-benchmarks
    resource: /raw/41-eval-benchmarks.md
    title: 41-eval-benchmarks.md
  - id: instr-data-synth
    resource: /raw/29-posttrain-data-synthesis.md
    title: 29-posttrain-data-synthesis.md
  - id: pretrain-data-pipeline
    resource: /raw/11-pretrain-data-pipeline.md
    title: 11-pretrain-data-pipeline.md
---

# 评测集去污染（Decontamination）

去污染是预训练数据流水线中独立于去重的一个阶段：从训练集中移除与评测集重叠的样本，常用 n-gram 重叠检测，命中阈值即剔除或屏蔽[^pretrain-data-pipeline]。它与「去重」解决的不是同一个问题——去重针对训练集内部的重复，去污染针对训练集与评测集之间的交叉[^pretrain-data-pipeline]。

在指令数据合成场景下，去污染被描述为「合成数据流程里最容易被跳过、后果最严重的一步」：合成数据里一旦混入评测集的题目或答案，评测分数会虚高，且这种虚高在换模型、换规模后依然存在[^instr-data-synth]。

从基准一侧看，去污染要防的是「训练数据覆盖题面」：基准的题目来源、判分方式与聚合口径决定了它会被怎样刷高，而训练语料里出现同分布题目正是常见刷榜手段之一[^eval-benchmarks]。

评测污染（contamination / leakage）指基准题目或其答案以某种形式进入了模型训练数据，使分数虚高；原文强调它不是一个能彻底消除的问题，而是一个必须被度量和披露的偏差来源[^eval-contamination]。

# 现象

- 评测分数被系统性高估，而且难以事后发现[^pretrain-data-pipeline]。
- 模型在特定评测集上表现异常好，但下游实际使用中并不复现同等水平；原文只给出「系统性高估」这一后果描述，未给出具体的分数偏差幅度[^pretrain-data-pipeline]。
- 合成数据造成的虚高具有持续性：换模型、换规模后依然存在，因此不能靠「换个模型再测一次」来排除污染[^instr-data-synth]。
- 题面被训练数据覆盖时，分数不再反映能力：LiveCodeBench 之所以使用持续新增的竞赛题并按发布时间切分，正是为了降低训练数据覆盖题面的风险[^eval-benchmarks]。
- 版本混淆会被误读成污染或能力差异：同一名字下的不同版本（如原始集与 Verified/Pro 变体）不可直接比较[^eval-benchmarks]。
- 污染的后果不是「所有分数都虚高同样的量」，而是不均匀：越流行、越早发布、越容易被抓取的基准污染越重，越小众、越新的基准相对干净[^eval-contamination]。
- 于是跨基准比较会出现「新基准上差距变小、旧基准上差距很大」的现象，这本身就是信号[^eval-contamination]。
- 「大模型提升幅度异常大」本身也可能是污染信号：同一个基准对小模型可能完全没见过，对大模型却可能已进入其训练语料[^eval-contamination]。
- 格式泄漏：模型没有记住答案，但见过大量该基准的题面模板，能靠格式线索和选项分布猜对[^eval-contamination]。

# 可能原因

- 训练语料中混入了评测集的原文或近似片段，模型在预训练阶段已经「见过」题目与答案[^pretrain-data-pipeline]。
- 只做了训练集内部的去重，没有单独执行去污染这一步；原文把去污染明确列为与去重并列的另一件事[^pretrain-data-pipeline]。
- 数据来源元数据（来源 URL、抓取时间、许可证标签）缺失，导致无法回溯某条样本是否与评测集同源[^pretrain-data-pipeline]。
- 合成管线把重心放在「生成」而轻视「过滤」：原文指出模式单一、事实错误、与评测集重叠导致分数虚高这三点，决定了合成管线里「过滤」比「生成」更重要[^instr-data-synth]。
- 去污染步骤被直接跳过；原文将其列为合成数据流程中最容易被跳过的一步[^instr-data-synth]。
- 主动刷榜：在训练中混入与评测集同分布的数据，是原文列出的常见刷榜手段之一[^eval-benchmarks]。
- 未核对基准版本与时间关系：没有确认是原始集还是 Verified/Pro 等变体，也没有对照基准发布时间与模型训练截止时间，就无法判断题面是否可能已被训练数据覆盖[^eval-benchmarks]。
- 路径一，预训练语料：网页、代码托管平台、题库站点大量转载基准题目与解题讨论[^eval-contamination]。
- 路径二，后训练数据间接泄漏：指令微调与偏好数据常由更强模型生成，而强模型可能已「记住」答案[^eval-contamination]。
- 路径三，公开答案：很多基准把参考答案、测试用例、评测脚本一起发布在网络上[^eval-contamination]。
- 路径四，格式泄漏：模型没有记住答案，但见过大量该基准的题面模板，能靠格式线索和选项分布猜对[^eval-contamination]。
- 污染程度与模型规模、训练数据量、基准的流行度都相关，因此同一份数据对不同规模模型的污染程度并不相同[^eval-contamination]。

# 排查入口

1. 确认流水线中是否存在独立的去污染阶段；原文给出的阶段划分为采集、正文抽取、质量过滤、去重、去污染、配比与打包[^pretrain-data-pipeline]。
2. 用 n-gram 重叠检测比对训练集与评测集，命中阈值即剔除或屏蔽[^pretrain-data-pipeline]。原文未给出具体的 n-gram 长度与命中阈值数值。
3. 检查是否只做了文档级处理而忽略跨文档的模板化重复——原文将「只做文档级去重，忽略跨文档的模板化重复」列为常见误区之一[^pretrain-data-pipeline]。
4. 核对数据版本号是否写进训练配置，否则结果无法复现，污染也难以定位[^pretrain-data-pipeline]。
5. 做精确匹配与词面重叠检测：对指令与答案**分别**做归一化（去标点、统一数字格式）后再比对[^instr-data-synth]。
6. 做语义近似检测：用嵌入向量找高相似样本，阈值按任务调；原文未给出具体阈值数值[^instr-data-synth]。
7. 做双向检查：既查评测题是否进了训练集，也查训练集是否被评测集覆盖[^instr-data-synth]。
8. 保留污染报告：记录检测方法、阈值、命中数量，便于复现与复核[^instr-data-synth]。
9. 对边界命中做人工复核，而不是一刀切——去污染会误删合法样本（同一道题的正常变体）[^instr-data-synth]。
10. 把「合成脚本、过滤规则、污染报告」一起版本化，否则数据无法复现[^instr-data-synth]。
11. 核对基准版本：确认是原始集还是 Verified/Pro 等变体；例如 SWE-bench 的 Verified 子集经人工筛除不可复现的题目，与原始集不可直接比较[^eval-benchmarks]。
12. 对照时间线：比较基准发布时间与模型训练截止时间，判断题面是否可能已被训练数据覆盖[^eval-benchmarks]。
13. 优先选用按发布时间切分、持续新增题目的基准（如 LiveCodeBench），从基准侧降低题面被覆盖的风险[^eval-benchmarks]。
14. 检查评测口径是否透明：是否公开提示模板、采样参数、判分脚本与原始输出，缺任何一项都应打折看待——「训练中混入同分布数据」这类刷榜手段正是靠不透明口径掩盖的[^eval-benchmarks]。
15. 第一类检测，n-gram 重叠：把基准题目与训练语料做长片段匹配，常见量级是十几个词以上的连续片段，命中即视为疑似；它对逐字转载有效，对改写、翻译、换数字无效[^eval-contamination]。
16. 第二类检测，向量近似：计算题目与语料片段的 embedding 相似度，能发现改述版本，但阈值难定、误报多[^eval-contamination]。
17. 第三类检测，扰动变体：对题目做同义替换、改变数值、调换选项顺序后重测，若分数明显下降，说明模型依赖的是记忆而非推理[^eval-contamination]。
18. 补充检测：只给题面不给选项、让模型补全答案，命中率异常高同样可疑[^eval-contamination]。
19. 做一致性检查：对同一模型在多个基准上的表现横向比对，若某基准显著高于同类基准，先怀疑污染[^eval-contamination]。
20. 把厂商自报分数与第三方复现结果分开看，不要混在同一张表里比较[^eval-contamination]。

# 缓解手段

- 私有留出集：自建题目，不公开发布，只在内部流转；原文称这是最可靠的手段，代价是失去外部可比性[^eval-contamination]。
- 动态生成：用模板或程序生成题目（数值随机、组合随机），每次评测重新生成，题目空间足够大时记忆无用[^eval-contamination]。
- 时间切分：只用模型训练截止日期之后发布的题目（例如按竞赛年份、按代码提交时间切分）；前提是能确认截止日期，而多数厂商并不精确披露[^eval-contamination]。
- 延迟公开：新基准尽量推迟发布完整题目与答案，或只公开少量样例与判分脚本[^eval-contamination]。
- 内部评测防污染：控制知悉范围，避免进入公开仓库与公开文档；题库与答案分离存储；每次评测记录题目版本与抽样种子；定期用扰动变体做「防作弊体检」；对参与出题与标注的人员做保密约定；对外分享只给分数与聚合统计，不给题目原文[^eval-contamination]。具体动作见[内部评测防污染检查清单](../procedure/internal-eval-contamination-checklist.md)。

# 对排名的影响

- 污染的后果不是「所有分数都虚高同样的量」，而是不均匀：越流行、越早发布、越容易被抓取的基准污染越重，越小众、越新的基准相对干净[^eval-contamination]。
- 由此跨基准比较会出现「新基准上差距变小、旧基准上差距很大」的现象，这本身就是信号[^eval-contamination]。
- 解读建议一：优先看有时间切分或动态生成的基准[^eval-contamination]。
- 解读建议二：对同一模型在多个基准上的表现做一致性检查，若某基准显著高于同类基准，先怀疑污染[^eval-contamination]。
- 解读建议三：把厂商自报分数与第三方复现结果分开看[^eval-contamination]。

相关页面：[评测污染：来源、检测与缓解](../source/eval-contamination.md)、[内部评测防污染检查清单](../procedure/internal-eval-contamination-checklist.md)、[评测基准选型检查清单](../procedure/benchmark-selection-checklist.md)、[基准饱和与刷榜](../concept/benchmark-saturation-and-gaming.md)、[评测基准分类](../concept/eval-benchmark-taxonomy.md)、[主流评测基准](../source/eval-benchmarks.md)、[指令数据合成](../source/instruction-data-synthesis.md)、[合成数据](../concept/synthetic-data.md)、[SFT 数据质量](../concept/sft-data-quality.md)、[指令数据合成检查清单](../procedure/instruction-data-synthesis-checklist.md)、[预训练数据流水线](../source/pretrain-data-pipeline.md)、[数据集去重](../concept/dataset-deduplication.md)。

[^eval-contamination]: 评测污染：来源、检测与缓解（/raw/42-eval-contamination.md），「污染从哪里来」「检测：从字面到语义」「缓解：让题目没机会被记住」「对排名的影响与解读」「内部评测的防污染清单」各节。
[^pretrain-data-pipeline]: 预训练数据流水线：采集、清洗、去重、配比（/raw/11-pretrain-data-pipeline.md），「去重：精确、近似与去污染」与「取舍与常见误区」两节。
[^instr-data-synth]: 指令数据合成：自我生成、过滤与去污染（/raw/29-posttrain-data-synthesis.md），「去污染」与「实践建议」两节。
[^eval-benchmarks]: 主流评测基准：MMLU、GPQA、AIME、SWE-bench 等（/raw/41-eval-benchmarks.md），「代码与工程」「基准饱和与『刷榜』」「使用建议：看题面、看口径、看版本」三节。
