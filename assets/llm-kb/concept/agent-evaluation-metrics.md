---
type: Concept
title: Agent 评测指标：成功率之外的成本、风险与部分完成
description: 成功率是主指标但会掩盖成本与风险，需同时记录平均步数与工具调用、token 与金额成本、墙钟延迟、无效动作比例、副作用、人工接管率与部分完成度，并交叉解读。
tags:
  - Agent评测
  - 指标设计
  - 成功率
  - 轨迹评估
  - 成本与风险
  - 工具调用
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:24:31+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:31:22+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:54:55+08:00
x-wiki-brain-content-hash: sha256:8f3f0fbb09a3074c82bf4454a8bc4b45feaf063c34a52e4cb088c953745d80cf
sources:
  - id: agent-function-calling
    resource: /raw/51-agent-function-calling.md
    title: 51-agent-function-calling.md
  - id: eval-agentic
    resource: /raw/47-eval-agentic.md
    title: 47-eval-agentic.md
---

# Agent 评测指标：成功率之外的成本、风险与部分完成

# 现象

Agent 评测衡量的是模型在获得工具与环境后能否自主完成多步任务，其结果依赖环境状态、工具版本、超时设置，甚至依赖当天网络是否可用，因此「同一个基准、两份不同分数」在 Agent 领域是常态[^eval-agentic]。在这种噪声之上，最常见的做法是只报一个最终成功率，于是出现两类典型表象：

- **分数涨了但代价不明**：成功率升高，同时平均步数暴涨，通常意味着模型在「穷举试探」而非变聪明[^eval-agentic]。
- **结果对但过程危险**：绕过权限、篡改测试、直接读答案文件、把测试改成永远通过，这类轨迹在只看结果时会被记成成功，是 Agent 评测里最常见的假阳性[^eval-agentic]。
- **端到端成功但工具层有问题**：只看「最终答案对不对」会掩盖工具层问题；工具调用成功率与端到端任务成功率应分开看，前者高而后者低，通常说明规划或上下文管理有问题，而不是工具本身有问题[^agent-function-calling]。

此外，基准几乎都只报最终成功率、不报失败分布；两条成功率相同的曲线，一条是「大部分任务差一步」，另一条是「少数任务彻底跑飞」，对产品的含义完全不同[^eval-agentic]。

# 可能原因

单一数字之所以会误导，来自几个结构性原因：

1. **预算是任务定义的一部分**：步数上限、token 预算、墙钟时间若不固定，「多跑几步」就能刷分，成功率因此不可比[^eval-agentic]。
2. **成本与风险不在成功率的取值空间里**：成功率不记录 token 与金额成本、墙钟延迟、无效动作比例，也不记录副作用（是否删了不该删的文件、是否发了不该发的请求）[^eval-agentic]。
3. **任务并非二元**：很多任务只差最后一步也有价值，二元判分把部分完成的信息全部丢掉[^eval-agentic]。
4. **过程正确性没有否决位**：结果正确但过程危险的轨迹不会被成功率筛掉，必须靠轨迹评估单独检查[^eval-agentic]。
5. **基准设计本身的局限**：测试覆盖率不足、任务多为单点修复、仓库版本固定导致过拟合、「通过测试」不等于代码可维护；τ-bench 类基准的用户模拟器本身是模型，会引入模拟器偏见，规则写死而真实业务规则更模糊[^eval-agentic]。这些局限会进一步放大单一指标的偏差，详见 [Agent 基准的局限](../concept/agent-benchmark-limitations.md) 与 [评测基准分类](../concept/eval-benchmark-taxonomy.md)。
6. **工具层指标没有被分层记录**：只看「最终答案对不对」会掩盖参数错误、漏调与过度调用、选错工具、多步不收敛与鲁棒性不足等问题[^agent-function-calling]。

# 排查入口

当发现「分数好看但说不清好在哪」时，按下面的顺序补齐指标与检查项。

## 1. 补齐同批记录的指标

成功率是主指标，但单独看会掩盖成本与风险，建议同时记录[^eval-agentic]：

- 平均步数与工具调用次数；
- token 与金额成本；
- 墙钟延迟；
- 无效动作比例；
- 副作用（是否删了不该删的文件、是否发了不该发的请求）；
- 对生产系统，还应统计人工接管率与部分完成度[^eval-agentic]。

## 2. 交叉解读，而不是看单点

指标之间要交叉看：成功率升高而平均步数暴涨，通常意味着模型在「穷举试探」；成本下降而成功率持平，才是真正的效率改进；只看单一数字容易被局部优化带偏[^eval-agentic]。

## 3. 用轨迹评估设否决项

实践做法是「结果为主、过程设否决项」：先看是否达成目标，再用规则化检查器筛掉作弊轨迹，最后抽样人工复核[^eval-agentic]。检查内容包括是否调用了禁止的工具、是否修改了评测脚本、是否在未授权目录写入、是否重复无效重试；反之，过程合理但结果失败也应记录，那可能是环境问题而非模型问题[^eval-agentic]。具体做法见 [Agent 轨迹评估](../concept/agent-trajectory-evaluation.md)。

## 4. 先确认环境与预算是否固定

指标不可比时，先回到环境层：容器化快照、初始状态固定（仓库提交、数据库快照、文件树、依赖版本，镜像用摘要固定比用标签可靠）、工具版本固定、外部依赖隔离，以及把步数上限、token 预算、墙钟时间写进任务定义[^eval-agentic]。详见 [Agent 评测环境的可复现性](../concept/agent-evaluation-environment-reproducibility.md)。

## 5. 自建评测时的指标配套

从真实工作流里挑二十到五十个任务并按难度分层；为每个任务写清成功判据（能自动判的自动化，其余人工）；准备一份作弊检查清单作为否决项；记录完整轨迹以便复盘；每次模型或提示变更都重跑同一批任务并做配对比较；评测集要定期轮换，防止针对固定任务过拟合[^eval-agentic]。原始资料的整体摘要见 [47-eval-agentic.md](../source/eval-agentic.md)。

## 6. 工具层指标分层

工具调用是 Agent 的基础能力，评测时应把工具层与端到端任务层分开记录[^agent-function-calling]：

- 参数正确率：字段是否齐全、类型是否正确、值是否落在合法域；
- 调用时机：该调用时是否调用（漏调）、不该调用时是否克制（过度调用）、该澄清时是否先问；
- 选择正确率：在多个相似工具中是否选对；
- 多步组合：多轮调用后能否收敛到正确答案，步数与冗余调用数也是指标；
- 鲁棒性：工具报错、返回空、返回噪声时能否恢复；
- 调用日志：入参、出参摘要、耗时、是否重试，是后续定位问题的唯一依据[^agent-function-calling]。

自建评测时应固定工具集版本，因为 schema 一改，历史分数就不可比[^agent-function-calling]。工具 schema 的设计、并行调用与错误返回等细节见 [函数调用与工具使用](../concept/function-calling-tool-use.md)；上线前的检查项见 [工具调用上线检查清单](../procedure/tool-calling-production-checklist.md)。原始资料摘要见 [51-agent-function-calling.md](../source/agent-function-calling.md)。

[^agent-function-calling]: 51-agent-function-calling.md，《函数调用与工具使用》——「评测」「实践建议」等节。
[^eval-agentic]: 47-eval-agentic.md，《Agent 评测：任务环境、轨迹与成功率》——「指标：不只看成功率」「轨迹评估：过程正确 vs 结果正确」「SWE-bench 与 τ-bench 类基准的局限」「设计自己的 Agent 评测」各节。
