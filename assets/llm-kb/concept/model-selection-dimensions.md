---
type: Concept
title: 模型选型的评测外维度：任务级成本、尾延迟、上下文与工具调用
description: 公开榜单只给能力区间，选型还要先判断开放权重自托管还是闭源 API，并按任务级成本、P95/P99 尾延迟、有效上下文、工具调用与供应商风险决策。
tags:
  - 模型选型
  - 评测
  - 成本
  - 延迟
  - 上下文
  - 工具调用
  - 供应商风险
  - 开放权重
  - 闭源API
  - 数据合规
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:29:45+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:08:18+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:08+08:00
x-wiki-brain-content-hash: sha256:da776f3ac4b97ec1b0184e055cdd297b2ea33d629bcc08357fc30fbbd62395f4
sources:
  - id: frontier-open-vs-closed
    resource: /raw/71-frontier-open-vs-closed.md
    title: 71-frontier-open-vs-closed.md
  - id: eval-model-selection
    resource: /raw/50-eval-model-selection.md
    title: 50-eval-model-selection.md
---

# 模型选型的评测外维度：任务级成本、尾延迟、上下文与工具调用

## 现象

选型的目标不是「选最强的模型」，而是「在给定约束下选最合适的模型」；公开榜单只能给出模型的大致能力区间，决定项目成败的往往是榜单不测的东西[^eval-model-selection]。实际项目里常见的落差表现是：

- 榜单分数靠前的候选上线后任务成功率不达预期，因为跑分分布与真实流量分布不一致[^eval-model-selection]。
- 按每百万 token 单价挑出的「便宜」模型，账单反而更高：不同模型的输出长度与重试率不同[^eval-model-selection]。
- 平均延迟达标，用户仍抱怨卡顿：体验由 P95 与 P99 尾延迟决定，而不是均值[^eval-model-selection]。
- 长文档任务在标称窗口之内就失败，因为标称窗口不等于有效窗口[^eval-model-selection]。
- 单任务都达标，端到端请求却失败：真实请求常常一次包含分类、检索、生成三段[^eval-model-selection]。
- 把榜单上几分之差当成决策依据，而真正决定成败的是交付形态：开放权重自托管还是闭源 API，两者在成本结构、数据边界、定制能力与锁定风险上差别很大[^frontier-open-vs-closed]。

## 可能原因

### 交付形态没有先定：开放权重还是闭源 API

「开放权重」只承诺权重文件可以下载并自部署，不等于开源；完整的开源还应包含训练代码、数据与配方，而多数所谓开放模型只发布权重、推理代码和模型卡[^frontier-open-vs-closed]。可用形态大致分三级：自行推理（要准备 GPU、推理框架和运维）、自行微调（继续预训练、监督微调、偏好优化，或用 LoRA 这类参数高效方法）、平台托管（第三方托管开放权重模型，按 token 计费，省运维但不省锁定）[^frontier-open-vs-closed]。

许可条款常对商用、再分发、蒸馏、输出用途有额外限制，且不同版本可能变化，上线前应逐条读许可，而不是默认「能下载就能商用」[^frontier-open-vs-closed]。两种形态的完整对比见 [开放权重与闭源 API](../concept/open-weights-vs-closed-api.md)。

### 成本口径不对

应按「每千次任务」算成本，而不是按每百万 token 算，并把判分、检索与重试的附加开销一并计入[^eval-model-selection]。展开见 [推理成本模型](../concept/inference-cost-model.md)。

交付形态还会改变成本的性质：闭源 API 是纯变动成本，按输入/输出 token 计费，无请求则无成本，现金流出与业务量同步；自托管是固定成本加运维，包括 GPU 采购或租用、机房与电力、推理框架调优、监控与值班、模型升级，其经济性取决于利用率——只有把卡跑满，单位 token 成本才可能低于 API，利用率低时自托管的实际成本往往是 API 的数倍[^frontier-open-vs-closed]。另有一个常被忽略的中间项是「闲置成本」：为峰值并发准备的容量在低谷时仍然计费，因此很多团队采用混合策略，基线流量自托管、突发流量走 API[^frontier-open-vs-closed]。

### 延迟只看均值

要区分首 token 延迟（影响交互感）与总时长（影响吞吐），并看 P95 与 P99 而不是均值，尾延迟决定体验[^eval-model-selection]。

### 上下文按标称窗口估算

长输入的成本随长度增长，一次超长调用可能比多次短调用更贵[^eval-model-selection]。标称窗口与有效窗口的区别见 [有效上下文长度](../concept/effective-context-length.md)。

### 工具调用与多语言没有单独测

结构化输出的稳定性、并行调用、错误恢复、对字段约束的遵循率都要单独测；中文与英文之外的语言也要单独测，很多模型在小语种上退化明显[^eval-model-selection]。上线前对照 [结构化输出上线检查清单](../procedure/structured-output-production-checklist.md)。

### 需求没有拆成可测用例

先别问「哪个模型好」，先问「我们要它做哪几件事」：把业务拆成原子任务，为每个任务定义输入分布、输出判据与可接受的错误代价，再从真实流量抽五十到两百条构成测试集并标注答案[^eval-model-selection]。方法见 [任务分解：把需求变成可测用例](../concept/task-decomposition-for-model-selection.md)。

### 数据驻留与合规边界没有审

自托管的最大优势是数据不出边界：输入、输出、日志、缓存全在自己掌控的环境里，便于做审计、脱敏与留存策略，对受监管行业或有明确数据驻留要求的企业常常是决定性因素[^frontier-open-vs-closed]。闭源 API 则需要审查：数据是否用于训练、保留多久、是否可关闭、子处理方是谁、跨境的路径如何；这些通常写在服务条款与数据处理附录里，必须以合同文本为准，而不能依据销售口头说明[^frontier-open-vs-closed]。

### 定制能力与锁定风险只算了一边

开放权重可以改结构、换分词器、做领域继续预训练、蒸馏到小模型；闭源 API 一般只提供有限的微调或提示层定制，且可能限制用其输出训练竞品模型[^frontier-open-vs-closed]。锁定风险两边都有，只是形式不同：API 的锁定在提示词、工具协议、微调产物和计费模型上，开放权重的锁定在硬件与框架上[^frontier-open-vs-closed]。

### 供应商风险被低估

稳定性看可用性历史、限流策略与区域部署；数据政策看输入是否用于训练、日志保留多久、是否支持零保留、有哪些合规认证；版本漂移指供应商可能在不改名的前提下更新模型，导致行为突变[^eval-model-selection]。开放权重与闭源前沿之间通常存在数月到更久的代差，但开源阵营追赶速度不慢，选型结论需要定期复核[^frontier-open-vs-closed]。应对与评估见 [供应商风险与版本漂移](../concept/vendor-risk-and-version-drift.md)。

### 决策矩阵权重没有跟业务约束对齐

候选模型按能力、成本、延迟、合规、生态、稳定性打分加权形成决策矩阵，但权重应由业务约束决定：客服场景延迟权重大，离线批处理成本权重大，受监管行业合规是否决项[^eval-model-selection]。榜单分数如何落到业务指标见 [榜单到业务的映射](../concept/benchmark-to-business-mapping.md)。

### 几个常见误区

把开放权重等同于免费（权重免费，算力和人是真金白银）；以为 API 一定更贵（中低流量、波动大的场景，API 通常更便宜，因为省掉了闲置容量）；忽视「能力差距是动态的」；忽略微调产物的归属与再分发限制——用自己的数据微调开放权重模型，输出模型的许可仍可能受上游条款约束[^frontier-open-vs-closed]。

## 排查入口

1. 先判断交付形态：合规与数据边界不满足就直接排除，能力再强也不能用；再比任务能力，差距在 1 到 2 个百分点内时，成本与工程因素应当占更大权重：[开放权重与闭源 API](../concept/open-weights-vs-closed-api.md)
2. 先拆任务、建自有测试集：[任务分解：把需求变成可测用例](../concept/task-decomposition-for-model-selection.md)
3. 按每千次任务重算成本，含判分、检索与重试开销，并区分固定成本与变动成本：[推理成本模型](../concept/inference-cost-model.md)
4. 核对标称窗口与有效窗口，评估超长调用的成本：[有效上下文长度](../concept/effective-context-length.md)
5. 单独测结构化输出稳定性与工具调用可靠性：[结构化输出上线检查清单](../procedure/structured-output-production-checklist.md)
6. 评估供应商稳定性、数据政策与版本漂移风险：[供应商风险与版本漂移](../concept/vendor-risk-and-version-drift.md)
7. 把榜单能力区间映射到业务指标与权重：[榜单到业务的映射](../concept/benchmark-to-business-mapping.md)
8. 走完整选型流程并做小流量 A/B 与季度复盘：[模型选型流程](../procedure/model-selection-workflow.md)
9. 回到原始资料摘要核对口径：[如何为业务选模型：评测之外的维度](../source/eval-model-selection.md)

离线跑分只能排掉明显不合适的候选，最终要在真实流量上验证：先小流量 A/B（例如几个百分点流量），观察任务成功率、人工接管率、用户反馈与成本，再逐步放量；人工评审要控制变量，同一批输入、盲评、随机顺序、多人交叉，问的是「哪个更好」而不是「哪个更差」[^eval-model-selection]。上线后按季度复盘：任务分布是否变了、模型是否被供应商更新、成本是否超预算、有没有更便宜且够用的替代品——选型不是一次性决策，而是需要持续维护的配置[^eval-model-selection]。

在开放权重与闭源 API 之间取舍时，先做一个 2 到 4 周的对照实验：同一批真实请求分别走 API 与自托管，记录质量（人工或自动评分）、P95 延迟、每百万 token 成本、运维投入，用数据决定，而不是用「自托管更安全」或「API 更强」这类先验；同时准备退出方案，把提示词、工具定义、评测集与微调数据与具体供应商解耦，降低切换成本[^frontier-open-vs-closed]。

[^eval-model-selection]: 如何为业务选模型：评测之外的维度（/raw/50-eval-model-selection.md）
[^frontier-open-vs-closed]: 开放权重 vs 闭源 API：能力、成本与合规（/raw/71-frontier-open-vs-closed.md）
