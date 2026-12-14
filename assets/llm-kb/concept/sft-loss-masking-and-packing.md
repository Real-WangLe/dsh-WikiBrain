---
type: Concept
title: SFT 损失掩码、packing 与多轮样本
description: SFT 只对回答部分计算损失，多轮样本逐轮掩码；packing 提高吞吐但必须隔离样本，截断策略需优先保留答案完整。
tags:
  - SFT
  - 损失掩码
  - packing
  - 多轮对话
  - 数据工程
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:42:30+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:18+08:00
x-wiki-brain-content-hash: sha256:0aad9cd2b23ed985bb4a350add867b1394cc54ce12dcd4d2f4c44d614df7ec51
sources:
  - id: posttrain-sft
    resource: /raw/21-posttrain-sft.md
    title: 21-posttrain-sft.md
---

# SFT 损失掩码、packing 与多轮样本

本页讨论监督微调（SFT）训练实现层面的三个细节：损失掩码、packing 与截断策略。它们不改变数据内容，却直接决定训练信号是否干净。背景与数据侧要求见 [监督微调（SFT）](../concept/supervised-fine-tuning.md)，原始资料摘要见 [21-posttrain-sft.md](../source/posttrain-sft.md)。

# 现象

- 评估分数莫名偏低，或模型表现偏「背答案」：这类 bug 不会报错，只会让指标悄悄变差[^posttrain-sft]。
- 算力有相当一部分花在复述用户输入上：如果输入部分也参与损失计算，训练效率会被明显浪费[^posttrain-sft]。
- 多轮样本学不会角色感：系统提示与用户输入未被忽略时，模型会把不该学的内容也当成目标[^posttrain-sft]。
- 超长样本上答案被切掉：截断位置选错时，模型看到的是残缺的目标[^posttrain-sft]。

# 可能原因

**损失掩码缺失或不完整。** 标准做法是只对回答部分计算损失，把输入部分的标签置为忽略位（常见实现里是 -100）[^posttrain-sft]。多轮样本要逐轮掩码，只保留每一轮助手的内容，系统提示与用户输入全部忽略[^posttrain-sft]。

**packing 未做样本隔离。** packing 是把多条短样本拼进同一个定长序列以提高吞吐，代价是样本之间可能互相「看见」：必须用注意力掩码或按样本重置位置编码来隔离，否则后一条样本的注意力会落到前一条的答案上，训练信号被污染[^posttrain-sft]。

**截断方向选错。** 从尾部截断会切掉答案，从头部截断会切掉指令；常见做法是优先保留答案完整，超长时对输入做截断或直接丢弃该样本[^posttrain-sft]。

# 排查入口

1. 抽查一条 batch 的标签张量，确认输入段（含系统提示与用户轮次）全部为忽略位，只有助手内容有监督信号[^posttrain-sft]。
2. 对多轮样本逐轮核对掩码，确认每一轮只保留助手内容[^posttrain-sft]。
3. 若启用了 packing，检查是否配置了注意力掩码或按样本重置位置编码；没有隔离就先把 packing 关掉做对照实验[^posttrain-sft]。
4. 检查截断实现：确认超长样本优先保留答案完整，而不是从尾部直接切[^posttrain-sft]。
5. 用同一份数据做小规模消融对照，观察指标是否随上述开关变化；原文建议先定评测、再做小规模消融，最后才扩数据量[^posttrain-sft]。

[^posttrain-sft]: 21-posttrain-sft.md，「损失掩码、packing 与多轮样本」一节
