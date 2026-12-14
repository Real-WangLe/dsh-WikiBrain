---
type: Procedure
title: 业务模型选型流程：任务分解、离线跑分、小流量 A/B 与季度复盘
description: 从把需求拆成原子任务并自建五十到两百条测试集开始，离线跑分排掉明显不合适的候选，再做小流量 A/B 与盲评人工评审，用决策矩阵加权选择并上线后按季度复盘；并加入 2 到 4 周 API 与自托管对照实验及供应商解耦退出方案。
tags:
  - 模型选型
  - 评测
  - 流程
  - 成本与延迟
  - 供应商风险
  - 交付形态
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:29:45+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:08:18+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:29+08:00
x-wiki-brain-content-hash: sha256:da4688bc8d19d0129b4f3d1c9ea4abe15a33aaea1422d388c24f8365c439bdeb
sources:
  - id: frontier-open-vs-closed
    resource: /raw/71-frontier-open-vs-closed.md
    title: 71-frontier-open-vs-closed.md
  - id: eval-model-selection
    resource: /raw/50-eval-model-selection.md
    title: 50-eval-model-selection.md
---

# 业务模型选型流程：任务分解、离线跑分、小流量 A/B 与季度复盘

## 适用条件

- 需要为某个具体业务场景在多个候选模型之间做选择，而不是单纯比较公开榜单排名。选型目标是「在给定约束下选最合适的模型」，公开榜单只能给出大致能力区间，决定成败的往往是榜单不测的维度：单次调用成本、尾延迟、上下文长度、工具调用可靠性、数据合规与供应商版本策略[^eval-model-selection]。
- 选型前先回答「用哪种交付形态」：开放权重自部署还是闭源 API 托管。两者在成本结构、数据边界、定制能力和锁定风险上的差别，往往比榜单上几分之差更能决定项目成败[^frontier-open-vs-closed]。形态对比见 [开放权重 vs 闭源 API：能力、成本与合规](../concept/open-weights-vs-closed-api.md)。
- 已有可抽取的真实流量样本，能够构成带标注答案的测试集；否则先补数据再进入本流程[^eval-model-selection]。
- 相关背景资料见 [50-eval-model-selection.md](../source/eval-model-selection.md)，维度定义见 [选型维度：成本、延迟、上下文与工具调用](../concept/model-selection-dimensions.md)。

## 步骤

1. 先不问「哪个模型好」，而问「我们要它做哪几件事」：把业务拆成原子任务，例如意图分类、信息抽取、摘要、长文档问答、代码修改、多轮工具调用等。拆解方法详见 [任务分解：把需求变成可测用例](../concept/task-decomposition-for-model-selection.md)[^eval-model-selection]。
2. 为每个原子任务定义三件事：输入分布（真实样本，含脏数据与边界）、输出判据（可自动判的用规则或单元测试，其余用 rubric 加人工）、可接受的错误代价[^eval-model-selection]。
3. 从真实流量里抽五十到两百条构成测试集并标注好答案；这一步做完，选型就从「感觉」变成「跑分」，而且跑的是自己的分布[^eval-model-selection]。
4. 在测试集里保留一部分端到端样本：真实请求常常一次包含分类、检索、生成三段，单任务都达标而组合起来失败是选型后期最常见的问题[^eval-model-selection]。
5. 离线跑分，按成本、延迟、上下文、工具调用、多语言等维度排掉明显不合适的候选。成本按「每千次任务」算而不是按每百万 token 算，并计入判分、检索与重试的附加开销；延迟区分首 token 延迟与总时长，看 P95 与 P99 而不是均值；上下文区分标称窗口与有效窗口；工具调用要单独测结构化输出稳定性、并行调用、错误恢复与字段约束遵循率；中文英文之外的语言单独测[^eval-model-selection]。
6. 评估供应商风险：稳定性看可用性历史、限流策略与区域部署；数据政策看输入是否用于训练、日志保留多久、是否支持零保留、有哪些合规认证；版本漂移用固定具体快照、建立回归评测、保留切换备用供应商的能力来应对；锁定风险看专有接口迁移成本与私有部署可行性[^eval-model-selection]。详见 [供应商风险与版本漂移](../concept/vendor-risk-and-version-drift.md)。
7. 先做一个 2 到 4 周的对照实验：同一批真实请求分别走 API 与自托管，记录质量（人工或自动评分）、P95 延迟、每百万 token 成本与运维投入，用数据决定，而不是用「自托管更安全」或「API 更强」这类先验[^frontier-open-vs-closed]。成本结构（固定成本、变动成本与闲置成本）的估算方法见 [推理成本模型：固定成本、变动成本与闲置成本](../concept/inference-cost-model.md)。
8. 同时准备退出方案：把提示词、工具定义、评测集与微调数据与具体供应商解耦，降低切换成本[^frontier-open-vs-closed]。
9. 在真实流量上做小流量 A/B（例如几个百分点流量），观察任务成功率、人工接管率、用户反馈与成本，再逐步放量[^eval-model-selection]。
10. 组织人工评审并控制变量：同一批输入、盲评、随机顺序、多人交叉，问的是「哪个更好」而不是「哪个更差」；高风险任务宁可保留人在环路，也不要为了自动化率牺牲正确率[^eval-model-selection]。
11. 把候选模型按维度打分（能力、成本、延迟、合规、生态、稳定性），加权形成决策矩阵；权重由业务约束决定——客服场景延迟权重大，离线批处理成本权重大，受监管行业合规是否决项[^eval-model-selection]。榜单分数如何映射到这些业务维度，见 [榜单能力到业务指标的映射](../concept/benchmark-to-business-mapping.md)。
12. 上线后按季度复盘：任务分布是否变了、模型是否被供应商更新、成本是否超预算、有没有更便宜且够用的替代品。选型不是一次性决策，而是需要持续维护的配置[^eval-model-selection]。

## 注意

- 离线跑分只能排掉明显不合适的候选，不能替代真实流量验证；最终结论必须来自小流量 A/B 与人工评审[^eval-model-selection]。
- 成本口径不要用「每百万 token」：不同模型的输出长度与重试率不同，按「每千次任务」算才可比[^eval-model-selection]。
- 延迟只看均值会掩盖体验问题，尾延迟（P95、P99）才决定体验[^eval-model-selection]。
- 长输入的成本随长度增长，一次超长调用可能比多次短调用更贵[^eval-model-selection]。
- 版本漂移是常被低估的风险：供应商可能在不改名的前提下更新模型，导致行为突变[^eval-model-selection]。
- 开放权重不等于免费：权重免费，算力和人是真金白银[^frontier-open-vs-closed]。
- 不要先验地认为 API 一定更贵：中低流量、波动大的场景，API 通常更便宜，因为省掉了闲置容量[^frontier-open-vs-closed]。
- 自托管的经济性取决于利用率：只有把卡跑满，单位 token 成本才可能低于 API；利用率低时，自托管的实际成本往往是 API 的数倍[^frontier-open-vs-closed]。
- 别忽略「闲置成本」：为峰值的并发准备的容量，在低谷时仍然计费；因此很多团队采用混合策略，基线流量自托管、突发流量走 API[^frontier-open-vs-closed]。
- 能力差距是动态的：开放权重与闭源前沿之间通常存在数月到更久的代差，但开源阵营的追赶速度不慢，选型结论需要定期复核[^frontier-open-vs-closed]。
- 许可条款常对商用、再分发、蒸馏、输出用途有额外限制，且不同版本可能变化；上线前应逐条读许可，而不是默认「能下载就能商用」[^frontier-open-vs-closed]。
- 微调产物的归属与再分发限制：用自己的数据微调开放权重模型，输出模型的许可仍可能受上游条款约束[^frontier-open-vs-closed]。
- 数据合规以合同文本为准：闭源 API 的数据是否用于训练、保留多久、是否可关闭、子处理方是谁、跨境路径如何，通常写在服务条款与数据处理附录里，不能依据销售口头说明[^frontier-open-vs-closed]。
- 测试集与榜单的取舍可对照 [评测集与榜单选型检查清单](../procedure/benchmark-selection-checklist.md)。

[^eval-model-selection]: 50-eval-model-selection.md《如何为业务选模型：评测之外的维度》——任务分解、成本/延迟/上下文/工具调用、供应商风险、小规模 A/B 与人工评审、决策矩阵与复盘各节
[^frontier-open-vs-closed]: 71-frontier-open-vs-closed.md《开放权重 vs 闭源 API：能力、成本与合规》——开放权重的可用形态、成本结构（固定成本 vs 变动成本）、数据驻留与合规、怎么选、常见误区、实践建议各节
