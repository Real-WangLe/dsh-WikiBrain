---
type: Concept
title: 评测方差与置信区间：Wilson、配对比较与显著性
description: 单次评测方差来自样本量、采样温度、题目难度分布与判分器，框架层还会叠加配置、缓存与并发噪声；比例指标用 Wilson 区间，成对比较按题计算差值或用 bootstrap，并考虑多重比较；补充基线表与回归项标注。
tags:
  - 评测
  - 方差
  - 置信区间
  - pass@k
  - 显著性
  - 可复现
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:21:36+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:28:04+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:55:53+08:00
x-wiki-brain-content-hash: sha256:4e84fde15551a66a840a13251fcba28c2df9cc9c2850fb4b218f828552b61f93
sources:
  - id: eval-harness-design
    resource: /raw/49-eval-harness-design.md
    title: 49-eval-harness-design.md
  - id: eval-passk-variance
    resource: /raw/45-eval-passk-variance.md
    title: 45-eval-passk-variance.md
---

# 评测方差与置信区间：Wilson、配对比较与显著性

## 现象

- 两个模型在榜单上差几个百分点，看起来有高下，但这类差距往往并不显著[^eval-passk-variance]。
- pass@k 随 k 单调递增，k 越大数字越好看；不同论文报出的 k、温度、样本量常常不一致，数字之间并不可比[^eval-passk-variance]。
- 只给一个百分比、不给题目数量与重复次数的榜单，误差可能大到足以覆盖整个排名差异[^eval-passk-variance]。
- 把 pass@100 的高分当作产品可用性证据是常见误用：实际用户往往只重试一两次[^eval-passk-variance]。
- 框架层面的噪声同样会表现为「数字飘」：换一台机器、换一个人跑同一份评测，结果对不上，差异无法归因到模型[^eval-harness-design]。
- 报表里混着不同版本判分器的结果，或缓存键漏掉采样参数而拿到旧结果，都会让对比失去意义[^eval-harness-design]。
- 并发过高触发限流后，大量失败样本被当成「模型不会」，分数被系统性压低[^eval-harness-design]。

## 可能原因

单次评测的方差主要来自四个方面[^eval-passk-variance]：

1. **样本量**：几十道题的标准误可达几个百分点，几百道题才降到 1–2 个百分点量级[^eval-passk-variance]。
2. **采样温度**：温度越高，同一题的结果越发散，pass@1 方差越大；贪心解码方差小，但会低估模型的生成能力[^eval-passk-variance]。
3. **题目难度分布**：过难（全错）与过易（全对）都不提供信息，方差主要来自中间难度的题[^eval-passk-variance]。
4. **判分器**：单元测试是否充分、答案抽取是否鲁棒，都会引入额外噪声[^eval-passk-variance]。

此外还有两类系统性误读：

- **k 的选择不当**：pass@k 只在 k 相同时可比；做研究可用较大的 k 刻画能力上界，做产品则更关心前几次交互内的成功率，pass@1 或「前三次内通过率」更贴近体验[^eval-passk-variance]。
- **采样去重缺失**：同一题多次采样若高度相似（低温度），k 次机会的实际信息量远小于 k，此时 pass@k 会高估探索能力[^eval-passk-variance]。

统计方法上的偏差同样会制造假显著：忽略配对会高估不确定性，忽略题目层面的聚类则会低估不确定性；多模型、多基准同时比较时若不考虑多重比较，总会有偶然的「显著」[^eval-passk-variance]。

框架与管线还会叠加一层可避免的方差[^eval-harness-design]：

- **配置未版本化**：提示硬编码在脚本里，几周后没人记得当时用的是哪一版，复现只能靠「环境玄学」[^eval-harness-design]。
- **缓存键不全**：请求级缓存若不以模型、完整提示、采样参数的哈希为键，就会命中旧结果[^eval-harness-design]。
- **并发与重试策略缺失**：限流、超时、服务端错误没有指数退避，失败样本被计入模型错误；带工具调用的 Agent 任务重试还可能污染状态，应重建环境[^eval-harness-design]。
- **只存总分**：没有逐样本记录，就无法做归因分析、换判分器复算与审计，「为什么降了」永远查不清[^eval-harness-design]。

## 排查入口

1. **先看样本量**：评审时最省时间的检查是看有没有报告样本量；没有题目数量与重复次数的结果不予采信[^eval-passk-variance]。
2. **比例指标用 Wilson 区间**：它比正态近似更稳，尤其在接近 0 或 1 时[^eval-passk-variance]。
3. **成对比较用配对方法**：同一批题上比较 A 与 B 时，按题计算差值再求均值与标准误，或用 bootstrap 重采样题目[^eval-passk-variance]。
4. **判显著的门槛**：不是「分数更高」，而是「配对差的置信区间不含 0」[^eval-passk-variance]。
5. **多重比较**：多模型、多基准同时比较时需额外处理，否则偶然的「显著」不可避免[^eval-passk-variance]。
6. **报告实践**：固定随机种子并写明；对关键结论至少用三个不同种子重复，报告均值与区间而不是单次最优；公开逐题原始结果（题目 ID、采样次数、通过数）让读者能自行重算；同时给出 pass@1 与 pass@k 并说明 k 的选择理由；跨论文比较前先对齐 n、k、温度与判分口径，对不齐就不要比[^eval-passk-variance]。
7. **配置即代码**：把模型标识与版本（写具体快照）、系统提示与用户模板、采样参数、判分器与判分提示、数据集版本与抽样种子、并发与重试策略都放进可版本化的配置文件，复现只需一个提交，差异可归因到配置[^eval-harness-design]。
8. **存逐样本记录**：样本 ID、输入哈希、模型原始输出、判分结果与理由、耗时、token 用量、配置指纹都要落成可查询的结构化明细（如 JSONL），汇总报表由明细派生[^eval-harness-design]。
9. **对比要成对并挂基线**：同一批样本上比较两个配置，而不是比较两次独立运行的均值；维护基线表，每次变更都与基线做配对显著性检验，并在报表中标出回归项[^eval-harness-design]。
10. **分层跑评测**：CI 里跑几十到一两百条覆盖关键能力的冒烟评测，几分钟内完成，用低温度与固定种子保证稳定，目标是拦住明显回归；离线大评测按天或按版本跑，覆盖完整基准与自建集，允许数小时[^eval-harness-design]。
11. **核对常见误区**：不要把不同版本判分器的结果混在一张表里；不要用同一次运行的分数据做显著性判断；检查缓存键是否漏掉采样参数；确认失败样本记录了失败原因，能区分「模型错」与「管线错」[^eval-harness-design]。

相关页面：

- 原始资料摘要：[45-eval-passk-variance.md](../source/eval-passk-variance.md)
- pass@k 的无偏估计与采样成本：[pass@k 估计](../concept/pass-at-k-estimation.md)
- 基准选择与报告口径核对：[基准选择清单](../procedure/benchmark-selection-checklist.md)
- 框架如何保证可复现与可扩展：[评测框架设计](../concept/evaluation-harness-design.md)
- 本页所依据的框架资料：[49-eval-harness-design.md](../source/eval-harness-design.md)
- 落地实现时的检查项：[评测框架实现清单](../procedure/eval-harness-implementation-checklist.md)

[^eval-passk-variance]: 45-eval-passk-variance.md，《pass@k、方差与置信区间》全文（含「单次评测的方差来自哪里」「置信区间与显著性」「报告实践」各节）。
[^eval-harness-design]: 49-eval-harness-design.md，《评测框架设计：可复现、可扩展与成本》全文（含「配置即代码」「缓存与并发」「结果存储与对比」「CI 中的小评测与离线大评测」「常见误区」各节）。
