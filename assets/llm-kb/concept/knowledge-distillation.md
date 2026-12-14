---
type: Concept
title: 知识蒸馏：logit 蒸馏与序列蒸馏
description: 教师到学生的两类监督信号：匹配完整概率分布的 logit 蒸馏与只用生成文本的序列蒸馏，以及词表对齐、温度/截断近似等工程约束；补充端侧把蒸馏用于把能力压进小容量而非只压体积，且蒸馏数据与端侧真实任务分布不符会在关键场景掉点。
tags:
  - 蒸馏
  - logit蒸馏
  - 序列蒸馏
  - 在线蒸馏
  - 模型压缩
  - 端侧推理
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:44:00+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:13:13+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:56:39+08:00
x-wiki-brain-content-hash: sha256:fc0a8865d16dc71c16d0d44d52fbf892c0934cbe61b0895d0ef1074e8825d14a
sources:
  - id: frontier-on-device
    resource: /raw/75-frontier-on-device.md
    title: 75-frontier-on-device.md
  - id: posttrain-distillation
    resource: /raw/28-posttrain-distillation.md
    title: 28-posttrain-distillation.md
---

# 知识蒸馏：logit 蒸馏与序列蒸馏

## 现象

蒸馏是把较大或较强的教师模型的能力转移到更小、更便宜的学生模型上的方法，既是降低推理成本的主要手段，也是「用强模型产出数据来训练弱模型」这套流程的理论基础。区分蒸馏形态的关键，是看学生收到的是哪一类信号：教师输出的概率分布（logit），还是教师生成的文本序列，两者能传递的信息量差别很大[^posttrain-distillation]。

- **logit 蒸馏（软标签蒸馏）**：学生匹配教师在每个词上的完整分布，损失通常是教师分布与学生分布之间的 KL 散度，常与真实标签的交叉熵加权组合。它传递的信息远多于「正确答案是哪个词」——教师对相近候选的相对偏好、对不确定位置的犹豫程度，都是有效监督信号[^posttrain-distillation]。
- **序列蒸馏**：只使用教师生成的文本，做普通的下一词预测。它丢掉了分布信息，但实现简单、可直接复用现有监督微调流程（见 [监督微调](../concept/supervised-fine-tuning.md)），且不受教师与学生词表不一致的限制[^posttrain-distillation]。
- **在线蒸馏**：学生自己生成序列，再由教师对这些序列逐词打分，学生在自己到达过的状态上学习，从而缓解曝光偏差（exposure bias），在长序列生成上通常更稳；代价是必须同时跑两个模型，教师前向是额外开销[^posttrain-distillation]。

经典结论是软标签比硬标签提供更多信息，尤其在学生容量较小、数据较少时更明显[^posttrain-distillation]。

放到端侧语境里，蒸馏的定位不只是「压体积」：它是用大模型产出的数据或分布来训小模型，把能力压进更小的容量[^frontier-on-device]。端侧落地的常见配方是三层压缩——选小模型、量化、蒸馏，其中蒸馏负责能力、量化负责体积，三者组合方式见 [端侧模型压缩配方](../concept/on-device-model-compression-recipe.md)[^frontier-on-device]。

## 可能原因

蒸馏后学生与教师之间仍存在差距，常见来源有以下几类：

- **词表不一致**：教师与学生分词器不同时，logit 无法直接对齐，需要做词表映射，或退化为序列蒸馏。相关背景见 [分词器与模型词表不一致](../concept/tokenizer-model-mismatch.md)[^posttrain-distillation]。
- **容量红利不可压缩**：教师规模带来的容量红利较难迁移，例如长上下文中的细节保持、复杂多步规划、罕见知识的召回；学生容量不够时，教师的表现无法被「压」进去[^posttrain-distillation]。可迁移与不可迁移的边界见 [蒸馏的能力迁移边界](../concept/distillation-capability-transfer.md)。
- **可迁移程度差异**：输出格式与风格、常见任务的解题套路、语言与术语习惯、拒答边界较易迁移；推理链的步骤结构、领域知识只部分迁移（学生能模仿形式，但不一定复制能力）[^posttrain-distillation]。
- **数据配比失衡**：纯蒸馏数据容易让学生过拟合教师的风格而丢失多样性，通常需要混入一定比例的真实任务数据；若用强模型产出数据，还需注意 [合成数据](../concept/synthetic-data.md) 的多样性问题[^posttrain-distillation]。
- **训练与推理分布不匹配**：传统蒸馏中学生训练时见的是教师的输出、推理时要自己生成，这一错位正是在线蒸馏要解决的问题[^posttrain-distillation]。
- **蒸馏数据与端侧真实任务分布不符**：端侧小模型会在关键场景掉点，这是端侧配方里最容易被忽略的一类损失来源[^frontier-on-device]。
- **量化放大蒸馏学到的错误模式**：蒸馏与量化不是简单叠加，量化会把蒸馏阶段学到的错误模式放大，因此两者需要按顺序推进并分别计量[^frontier-on-device]。
- **端侧硬约束收紧能力边界**：内存（权重、键值缓存、运行时开销三者叠加）、内存带宽、功耗与散热、无网络，共同决定端侧不能照搬云端大模型方案；上下文长度受内存限制、知识截止与更新困难、复杂推理与工具编排弱于大模型，常见架构是「端侧小模型负责意图理解与常规问答，复杂请求上云」的混合模式[^frontier-on-device]。

常见误区是把蒸馏当作免费获得同等能力的捷径：经验上蒸馏能显著缩小差距，但很难完全消除，且教师越强、学生越小，差距越明显[^posttrain-distillation]。

## 排查入口

按以下顺序核对蒸馏方案是否可行、效果是否可信：

1. **先确认信号类型**：需要分布级监督就用 logit 蒸馏；若词表无法对齐或希望复用现有监督微调流程，则退化为序列蒸馏[^posttrain-distillation]。
2. **检查词表对齐**：教师与学生分词器是否一致；不一致时是否已做词表映射，或已明确退化为序列蒸馏[^posttrain-distillation]。
3. **评估存储与通信开销**：工程折中是用截断到前若干名、或带温度的 softmax 近似教师分布，以降低存储与通信开销（原文未给出具体截断名次与温度取值）[^posttrain-distillation]。
4. **做数据配比实验**：先验证纯蒸馏数据与混入真实任务数据的比例，避免学生只学到教师风格[^posttrain-distillation]。
5. **用对评估指标**：用「学生对比教师」在留出集上的胜率、以及任务指标来评估，而不是训练损失[^posttrain-distillation]。
6. **叠加压缩手段时分别计量**：若目标是压缩部署成本，量化与蒸馏可以叠加，但要分别评估各自带来的损失，避免小误差累积成不可用[^posttrain-distillation]；量化本身的取舍见 [模型量化](../concept/model-quantization.md)。
7. **核对合规与许可**：用教师模型输出训练学生涉及教师的服务条款与许可，部分商用接口明确禁止用其输出训练竞争模型，部分开放权重许可对「用输出改进其他模型」有额外限制；需确认是否允许该用途、是否要求署名或沿用相同许可、是否限制商业竞争场景，这直接决定蒸馏产物的可用范围[^posttrain-distillation]。
8. **端侧场景先确认是否真的需要端侧**：如果只是为省成本，云端小模型加缓存往往更简单；确定要做后按「设备内存预算、模型规模、量化方案、实测」的顺序倒推[^frontier-on-device]。
9. **端侧按固定顺序推进并端到端验收**：建议「先蒸馏定型、再量化压缩、最后在目标设备上端到端评测」；验收指标取首字延迟、稳定吞吐、峰值内存、发热后的降频表现，而不是只看一次跑分[^frontier-on-device]。

原始资料摘要见 [28-posttrain-distillation.md](../source/posttrain-distillation.md)[^posttrain-distillation]。

[^posttrain-distillation]: 28-posttrain-distillation.md，《蒸馏：logit 蒸馏、序列蒸馏与能力迁移》全文（含「logit 蒸馏与序列蒸馏」「在线蒸馏」「能迁移什么、不能迁移什么」「合规与许可」「实践建议」各节）。
[^frontier-on-device]: 75-frontier-on-device.md，《端侧与边缘推理》全文（含「硬约束：内存、功耗、散热、无网络」「小模型、量化与蒸馏的组合」「隐私优势与能力边界」「实践建议」各节）。
