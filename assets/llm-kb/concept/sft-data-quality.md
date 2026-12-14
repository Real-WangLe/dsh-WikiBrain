---
type: Concept
title: SFT 数据质量与多样性
description: SFT 数据应质量与多样性优先于数量，包含去重与近重复检测、难度分层、覆盖度清单和风格一致等可操作做法；本页补充指令合成中的主题/动作词/输出格式标签配额、难度分层、长度分布与语言风格控制。
tags:
  - SFT
  - 数据质量
  - 数据多样性
  - 监督微调
  - 指令数据合成
  - 去污染
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:42:30+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:46:23+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:17+08:00
  - by: human:reviewer
    at: 2026-12-14T13:58:19+08:00
x-wiki-brain-content-hash: sha256:3865ce87fdd5dfab9ab95c5b764a3ee3acab1746fc96ae89f990f4620c44fc96
sources:
  - id: instr-data-synth
    resource: /raw/29-posttrain-data-synthesis.md
    title: 29-posttrain-data-synthesis.md
  - id: posttrain-sft
    resource: /raw/21-posttrain-sft.md
    title: 21-posttrain-sft.md
---

# SFT 数据质量与多样性

## 现象

- 公开经验里反复出现同一条结论：几千条精心筛选的样本，往往胜过几十万条噪声数据[^posttrain-sft]。
- 数据里存在完全重复时，模型会死记模板；语义近重复（同义改写的同一题）同样降低多样性收益[^posttrain-sft]。
- 同一份数据里出现互相矛盾的格式偏好时，模型会学到「随机挑一种」[^posttrain-sft]。
- 典型症状是「训练集很好、线上变差」：此时应优先怀疑格式过拟合与遗忘，而不是数据不够[^posttrain-sft]。
- 合成数据最典型的症状是「看起来很多、实际覆盖很窄」：模型倾向生成结构相似的指令，规模上去了但覆盖度没上去[^instr-data-synth]。
- 答案长度高度单一，模型会学到「长度即质量」；语言与风格单一则出现风格塌缩[^instr-data-synth]。
- 评测分数虚高：合成数据里混入评测集题目或答案后，分数虚高在换模型、换规模后依然存在[^instr-data-synth]。

## 可能原因

- 把 SFT 当知识注入通道，用大量百科问答去训：结果是模型学会了问答腔调却没学会事实，还更容易出现幻觉式的自信[^posttrain-sft]。
- 缺少去重与近重复检测，模板句与同义改写样本反复出现，稀释了有效多样性[^posttrain-sft]。
- 难度不分层：样本难度单一，要么只保住格式与流畅度，要么只堆难题而牺牲基础格式[^posttrain-sft]。
- 覆盖度有缺口：任务类型（抽取、改写、分类、代码、多轮）、长度分布、语言、拒答与澄清场景没有逐项核对[^posttrain-sft]。
- 风格不一致：同一份数据内格式偏好自相矛盾[^posttrain-sft]。
- 扩展阶段失控：没有显式维护主题、动作词、输出格式的标签与配额，模型自由扩写就会同质化[^instr-data-synth]。
- 过滤环节缺位：合成管线里「过滤」比「生成」更重要，模式单一、事实错误、与评测集重叠这三点风险都靠过滤兜住[^instr-data-synth]。
- 让强模型既生成又自评，容易产生自我肯定的偏差[^instr-data-synth]。
- 去污染被跳过：这是合成数据流程里最容易被跳过、后果最严重的一步[^instr-data-synth]。

## 排查入口

1. 做去重与近重复检测，先清掉完全重复与语义近重复样本，详见[数据集去重](../concept/dataset-deduplication.md)[^posttrain-sft]。
2. 做难度分层：简单样本保住格式与流畅度，困难样本提升推理与长尾处理，按比例混合而不是全堆难题[^posttrain-sft]。
3. 过一遍覆盖度清单：任务类型（抽取、改写、分类、代码、多轮）、长度分布、语言、拒答与澄清场景，逐项打勾[^posttrain-sft]。
4. 统一风格：确认同一份数据里不出现互相矛盾的格式偏好[^posttrain-sft]。
5. 先定评测再扩数据：任务成功率、格式合规率、拒答正确率、通用能力回归四类指标同时看，并做小规模消融后再扩数据量[^posttrain-sft]。
6. 上标签配额：显式维护主题、动作词、输出格式三类标签，按标签配额生成，避免扩展阶段同质化[^instr-data-synth]。
7. 按任务类型配额分配比例：抽取、分类、改写、多轮、代码、拒答，按部署需求分配，而不是平均分[^instr-data-synth]。
8. 难度分层按通过率定比例：简单样本保证格式与流畅度，困难样本提升上限，比例可参考模型当前通过率，保留一部分刚好在能力边缘的样本[^instr-data-synth]。
9. 控长度分布与语言风格：避免所有答案都是同一长度；多语言、口语与书面、不同人称都要有，减少风格塌缩[^instr-data-synth]。
10. 过滤四件套：规则校验（格式是否合法、代码能否运行、数学答案能否被解析器验证、引用是否存在）、模型校验（正确/部分正确/错误）、一致性校验（多次采样看答案是否收敛，分歧大的样本降权）、人工抽检（按任务类型分层抽样估计错误率）[^instr-data-synth]。
11. 做去污染：对指令与答案分别归一化后做精确匹配与词面重叠检测，用嵌入向量做语义近似检测（阈值按任务调），并做双向检查（评测题是否进训练集、训练集是否被评测集覆盖），保留污染报告记录检测方法、阈值与命中数量；边界命中应人工复核而不是一刀切[^instr-data-synth]。
12. 先小规模试跑几百条，人工评估错误率与多样性再放量；把合成脚本、过滤规则、污染报告一起版本化；任何合成数据都要与真实人工数据混合使用，纯合成数据容易让模型学会「像数据生成器」而不是「像助手」[^instr-data-synth]。

相关页面：[监督微调（SFT）](../concept/supervised-fine-tuning.md)、[SFT 训练检查清单](../procedure/sft-training-checklist.md)、[SFT 后训练资料](../source/posttrain-sft.md)、[指令数据合成](../source/instruction-data-synthesis.md)、[合成数据](../concept/synthetic-data.md)、[评测集去污染](../concept/benchmark-decontamination.md)、[指令数据合成检查清单](../procedure/instruction-data-synthesis-checklist.md)。

[^posttrain-sft]: 21-posttrain-sft.md，「数据：质量与多样性优先于数量」与「实践建议」两节
[^instr-data-synth]: 29-posttrain-data-synthesis.md，「种子指令到扩展」「用强模型生成答案与校验」「去污染」「多样性控制与难度分布」「实践建议」各节
