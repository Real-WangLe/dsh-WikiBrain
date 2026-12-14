---
type: Procedure
title: RLVR 与 GRPO 落地检查清单：验证器、难度分层与监控
description: 先给判定函数本身写测试用例并小规模核对奖励与人工判断的相关性，再按难度分层保留中等偏难样本、监控组内奖励分布与有效样本比例、平均长度与 KL，并做词面与语义两级去污染与通用能力回归评测。
tags:
  - 强化学习
  - RLVR
  - GRPO
  - 落地检查
  - 排障
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:45:24+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:50+08:00
x-wiki-brain-content-hash: sha256:5af8d45e76456316023b88c3be233891d17ee671f352b48803b319074ac9b89b
sources:
  - id: posttrain-rlvr-grpo
    resource: /raw/24-posttrain-rlvr-grpo.md
    title: 24-posttrain-rlvr-grpo.md
---

# RLVR 与 GRPO 落地检查清单：验证器、难度分层与监控

本页把[可验证奖励强化学习（RLVR）](../concept/rlvr-verifiable-rewards.md)与 [GRPO（分组相对策略优化）](../concept/grpo.md)从零落地时的检查项按顺序串起来，覆盖验证器自测、奖励设计、难度分层、采样预算、训练监控与风险对抗。资料出处见文末脚注，未在原文出现的数值本页不补写。

# 适用条件

- 任务答案可判定，且模型在该任务上已有一定基础能力：数学、代码、结构化抽取、工具调用、格式服从[^posttrain-rlvr-grpo]。
- 有程序化判定手段可用：数学题比对最终答案、代码题跑单元测试、工具调用校验参数与返回、格式题用解析器检查[^posttrain-rlvr-grpo]。
- 已准备好沙箱运行生成的代码与隐藏用例[^posttrain-rlvr-grpo]。
- 反向条件：若模型在某个任务上成功率接近零（随机采样拿不到任何正例）或接近一（组内没有区分度），该任务当前不适合直接上 RLVR[^posttrain-rlvr-grpo]。

# 步骤

1. 先给验证器本身写测试用例。判定函数必须先被验证，避免出现「奖励函数有 bug，模型学会了 bug」[^posttrain-rlvr-grpo]。
2. 用一个小规模实验确认奖励与人工判断的相关性，再放大训练规模[^posttrain-rlvr-grpo]。
3. 明确奖励的判定类别：答案匹配（从生成文本中抽取最终答案并与标准答案规范化比较）、单元测试（按隐藏用例通过比例给分）、格式与结构校验（指定字段、合法 JSON、允许的工具）、约束满足（长度、引用来源、禁用词等硬性规则）[^posttrain-rlvr-grpo]。
4. 把「格式奖励」与「正确性奖励」分开加权：先让模型学会按格式输出，再追求正确率[^posttrain-rlvr-grpo]。
5. 给奖励留出部分分（如测试通过率），避免使用纯零一信号——纯零一信号在长链条任务上很难学[^posttrain-rlvr-grpo]。
6. 做难度分层，只保留「中等偏难」的样本；组内奖励全对或全错时归一化后优势全为零，该样本对训练没有贡献，这正是难度过滤在 RLVR 里重要的原因[^posttrain-rlvr-grpo]。
7. 按组大小实际估算采样预算：开源实现里组大小常见 8 到 16，原始 GRPO 论文用的组更大（64）；每个提示要生成整组完整回答，长思维链任务上这一步就是主要开销，按上限估算会严重低估采样预算[^posttrain-rlvr-grpo]。
8. 建立训练监控指标：组内奖励分布、有效样本比例、平均长度与 KL[^posttrain-rlvr-grpo]；KL 惩罚的机制与失效形态见 [KL 惩罚与奖励投机](../concept/kl-penalty-and-reward-hacking.md)。
9. 对抗奖励投机：使用隐藏测试、多套判定与人工抽检，防止模型靠猜格式、针对可见用例写死输出或在代码里直接打印期望值绕过判定[^posttrain-rlvr-grpo]。
10. 对训练数据与评测数据做词面与语义两级去污染，具体做法见[评测数据去污染](../concept/benchmark-decontamination.md)[^posttrain-rlvr-grpo]。
11. 混入通用数据并做回归评测，防止过度在数学与代码上强化而损害写作、长文理解等通用能力[^posttrain-rlvr-grpo]。
12. 针对探索瓶颈补手段：提高采样温度、增大组大小、混入少量提示，或使用由易到难的课程式数据[^posttrain-rlvr-grpo]。

完整背景与延伸阅读见资料页[24-posttrain-rlvr-grpo.md](../source/posttrain-rlvr-grpo.md)。

# 注意

- **长度暴涨不等于变强**：一旦平均长度暴涨而正确率不涨，通常是模型在钻格式或长度的空子，而不是真的变强了[^posttrain-rlvr-grpo]。此时应先查判定函数与长度约束，而不是继续加训练步数。
- **难度塌缩**：训练集被刷到接近满分后有效梯度消失、指标停滞，需要持续补充更难的数据[^posttrain-rlvr-grpo]。
- **答案泄漏**：训练数据与评测数据重叠会让分数虚高，因此去污染是上线前的必检项[^posttrain-rlvr-grpo]。
- **能力窄化**：只做数学与代码强化存在通用能力退化风险，回归评测不能省[^posttrain-rlvr-grpo]。
- **工程复杂度换采样成本**：GRPO 用组内奖励的均值与标准差归一化替代价值模型，省掉了与策略同规模的 critic，但代价是每个提示都要生成整组完整回答[^posttrain-rlvr-grpo]。预算表必须按组大小重算。

[^posttrain-rlvr-grpo]: 24-posttrain-rlvr-grpo.md（《可验证奖励强化学习：RLVR 与 GRPO》），「可验证奖励从哪来」「GRPO：去掉价值模型」「适用边界与稀疏奖励」「风险」「实践建议」各节。
