---
type: Procedure
title: SSM 与混合架构评估检查清单
description: 评估 SSM 或混合架构时，用长文精确检索、顺序敏感任务与多跳引用三类任务检验，并确认推理框架 kernel 支持与真实 batch 下的显存延迟。
tags:
  - SSM
  - 混合架构
  - 模型评估
  - 长上下文
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:21:42+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:54+08:00
x-wiki-brain-content-hash: sha256:0cea947fcd7d559473a9258c6d346a49331908f86886b5028dead7fe44108107
sources:
  - id: ssm-hybrid-architectures
    resource: /raw/10-arch-ssm-hybrid.md
    title: 10-arch-ssm-hybrid.md
---

# SSM 与混合架构评估检查清单

## 适用条件

- 正在考虑用状态空间模型（SSM）或混合架构替换现有 Transformer 栈，需要一套可执行的验证顺序。
- 目标是「超长上下文 + 高吞吐」，混合架构值得试点，但要先确认推理框架支持其 kernel，并测算真实 batch 下的显存与延迟[^ssm-hybrid-architectures]。
- 不适用：目标是通用对话与工具调用时，现有 Transformer 生态仍是默认选择[^ssm-hybrid-architectures]。
- 前提认知：注意力是「无损检索、平方成本」，SSM 是「有损压缩、线性成本」，评估的核心就是判断这条取舍在当前任务上是否划算[^ssm-hybrid-architectures]。

## 步骤

1. **先确认动机是长序列成本。** SSM 计算量 O(n)、推理显存 O(1)，不随上下文增长；注意力是 O(n²) 计算与 O(n) 的 KV 缓存。线性省的是长序列成本，短序列上优势不明显，质量与生态的差距反而更突出[^ssm-hybrid-architectures]。
2. **不要只看困惑度或通用榜单。** 通用指标无法反映架构在精确回忆上的差异，必须自建任务集[^ssm-hybrid-architectures]。
3. **构造三类任务。** 长文精确检索（needle 变体）、顺序敏感任务（复制、排序、计数）、多跳引用；只有第三类接近可用，才考虑替换[^ssm-hybrid-architectures]。
4. **对照纯 SSM 的已知短板。** 短板集中在需要精确回忆的任务：从长文中逐字取出一个字符串、按位置复制、做多跳精确引用；固定容量的状态天生不适合「无损存储」，而这正是注意力的强项[^ssm-hybrid-architectures]。架构背景见 [状态空间模型](../concept/state-space-models.md)。
5. **核对混合比例与「锚点」数量。** 混合架构多数层用 SSM 或线性注意力，少数层插入标准注意力，以保留若干个精确检索的锚点；评估时要确认注意力层是否足以补上召回弱项，以及长上下文 KV 总量是否按预期成比例下降[^ssm-hybrid-architectures]。详见 [混合 SSM-注意力架构](../concept/hybrid-ssm-attention-architectures.md)。
6. **确认推理框架支持其 kernel。** Mamba 让 B、C 与步长 Δ 变成输入的函数后，「时不变」被打破、卷积技巧失效，只能走并行扫描，依赖把状态留在片上 SRAM、用重计算降低反向显存的 IO 感知 kernel；kernel、量化、并行策略、微调工具链都围绕 Transformer 建设多年，换架构意味着重做很多基础设施[^ssm-hybrid-architectures]。
7. **测算真实 batch 下的显存与延迟。** 不要只看单请求数字，混合架构的收益要在真实 batch 下验证[^ssm-hybrid-architectures]。
8. **评估状态容量是否够用。** 状态容量是可调参数，但「多大才够」没有通用答案，取决于任务对记忆精度的要求；SSM 没有窗口概念，状态容量就是隐含的记忆上限，超出后照样遗忘[^ssm-hybrid-architectures]。原文未给出具体容量数值。判定口径参见 [有效上下文长度](../concept/effective-context-length.md)。
9. **专门评测长度泛化。** 长度泛化来自递推本身而非位置编码，实际表现需要专门评测，学术结果与生产表现也常有差距[^ssm-hybrid-architectures]。
10. **检查训练并行性。** 递推结构在张量并行、序列并行上的切分方式与注意力不同，直接套用 Transformer 的并行配方会低效[^ssm-hybrid-architectures]。

## 注意

- **误区一：把「线性复杂度」等同于「全面更优」。** 线性省的是长序列成本，短序列上优势不明显，质量与生态的差距反而更突出[^ssm-hybrid-architectures]。
- **误区二：认为 SSM 没有「上下文窗口」。** 它没有窗口概念，但状态容量就是隐含的记忆上限，超出后照样遗忘[^ssm-hybrid-architectures]。
- **误区三：忽略训练并行性。** 直接套用 Transformer 的并行配方会低效[^ssm-hybrid-architectures]。
- 构造 needle 变体时，可结合 [中间遗忘](../concept/lost-in-the-middle.md) 关注插入位置对召回的影响；原文只要求做 needle 变体，未给出位置分布与样本量[^ssm-hybrid-architectures]。
- 三类任务的具体阈值、通过标准与数据集规模，原文未给出，需按业务场景自行定义并记录。

[^ssm-hybrid-architectures]: 10-arch-ssm-hybrid.md，「SSM 与注意力的根本差异」「混合架构的动机」「现状与局限」「实践建议」「常见误区」各节。
