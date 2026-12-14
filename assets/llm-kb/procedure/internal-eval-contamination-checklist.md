---
type: Procedure
title: 内部评测防污染检查清单
description: 自建评测集控制知悉范围、题库与答案分离、记录题目版本与抽样种子、定期扰动体检、对外只给聚合统计的检查清单。
tags:
  - 评测
  - 污染
  - 基准
  - 流程
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:16:37+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:19+08:00
x-wiki-brain-content-hash: sha256:402318e95355f3f3dc9b01ab95f50822a2320f92fea1c796dbe82caf50530aeb
sources:
  - id: eval-contamination
    resource: /raw/42-eval-contamination.md
    title: 42-eval-contamination.md
---

# 内部评测防污染检查清单

## 适用条件

本清单用于自建（内部）评测集的搭建与日常运行，目标是让内部评测的数字具备解释力，并能在供应商换版本后做重复比较[^eval-contamination]。

适用于以下情形：

- 需要长期跟踪同一模型或不同供应商模型的能力变化，而不是一次性跑公开榜单。
- 评测结果会用于采购、验收或对外沟通，因此必须能说明分数没有被训练数据「记住」[^eval-contamination]。

不适用于：需要与外部结果横向对比的场景。私有留出集虽然是最可靠的手段，代价正是失去外部可比性[^eval-contamination]；这类需求应参考 [基准选型检查清单](benchmark-selection-checklist.md)。

## 步骤

1. 控制知悉范围：自建题目不公开发布，只在内部流转，避免进入公开仓库与公开文档[^eval-contamination]。
2. 题库与答案分离存储，避免答案随题面一起扩散[^eval-contamination]。
3. 每次评测记录题目版本与抽样种子，保证同一版本可复现、跨版本可比较[^eval-contamination]。
4. 定期用扰动变体做「防作弊体检」：对题目做同义替换、改变数值、调换选项顺序后重测，若分数明显下降，说明模型依赖的是记忆而非推理[^eval-contamination]。
5. 对参与出题与标注的人员做保密约定[^eval-contamination]。
6. 对外分享时只给分数与聚合统计，不给题目原文[^eval-contamination]。
7. 结果解读时做一致性检查：若某基准显著高于同类基准，先怀疑污染，而不是先归因于能力提升[^eval-contamination]。

## 注意

- 污染无法彻底消除，只能被度量和披露；清单的作用是压低污染、并让残留偏差可见[^eval-contamination]。
- 污染程度与模型规模、训练数据量、基准流行度相关：同一基准对小模型可能完全没见过，对大模型却可能已进入训练语料，因此「大模型提升幅度异常大」本身也是污染信号[^eval-contamination]。
- 扰动体检只能发现依赖记忆的模型；字面 n-gram 重叠对改写、翻译、换数字无效，向量近似则阈值难定、误报多，单一检测手段都不足以下结论[^eval-contamination]。
- 若希望进一步降低记忆收益，可考虑动态生成（数值随机、组合随机，每次评测重新生成）与时间切分（只用训练截止日期之后发布的题目），但时间切分的前提是能确认截止日期，而多数厂商并不精确披露[^eval-contamination]。
- 污染的后果不是所有分数等量虚高，而是不均匀：越流行、越早发布、越容易被抓取的基准污染越重，越小众、越新的基准相对干净[^eval-contamination]。
- 相关背景见 [评测污染与去污染](../concept/benchmark-decontamination.md)，资料出处见 [评测污染：来源、检测与缓解](../source/eval-contamination.md)。

[^eval-contamination]: 42-eval-contamination.md，《评测污染：来源、检测与缓解》——「污染从哪里来」「检测：从字面到语义」「缓解：让题目没机会被记住」「对排名的影响与解读」「内部评测的防污染清单」各节。
