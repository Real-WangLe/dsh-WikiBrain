---
type: Source
title: 指令数据合成：自我生成、过滤与去污染（资料摘要）
description: 一份讲如何用模型批量生产指令—回答数据，覆盖种子指令扩展、答案生成与校验、去污染、多样性控制及实践建议的资料。
tags:
  - 指令数据合成
  - 合成数据
  - 数据质量
  - 去污染
  - 对齐训练
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:46:23+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:38+08:00
x-wiki-brain-content-hash: sha256:33110097fae4cf94525ae1b6f4867217d0de79709d59e64480186a6afdf0ab5f
sources:
  - id: instr-data-synth
    resource: /raw/29-posttrain-data-synthesis.md
    title: 29-posttrain-data-synthesis.md
---

# 指令数据合成：自我生成、过滤与去污染（资料摘要）

# 资料信息

- 资料标题：指令数据合成：自我生成、过滤与去污染[^instr-data-synth]
- 原始文件：`/raw/29-posttrain-data-synthesis.md`[^instr-data-synth]
- 版本、作者、生效日期：原文未给出[^instr-data-synth]
- 主题定位：用模型（而非纯人工）批量生产「指令—回答」训练样本的工程方法，属于后训练数据准备环节[^instr-data-synth]

# 覆盖范围

## 讲了什么

- **总体判断**：指令数据合成在开源对齐实践中几乎是标配，从少量种子指令出发，让强模型扩写、生成答案、再过滤，可得到数万到数十万条可用数据；但风险集中在模式单一、事实错误、与评测集重叠导致分数虚高三点，因此管线里「过滤」比「生成」更重要[^instr-data-synth]。
- **管线骨架**：种子指令 → 扩展 → 生成答案 → 过滤 → 配比[^instr-data-synth]。
- **种子与扩展**：种子取自人工编写的少量高质量指令，需覆盖任务类型与难度；扩展分「深度」（加约束、加推理步骤）与「广度」（换主题、换领域、换输出形式）两个方向，演化式指令生成会把简单指令逐步改造成复杂指令并记录演化路径以控制难度[^instr-data-synth]。
- **同质化控制**：扩展阶段最易失控的是同质化，缓解办法是显式维护主题、动作词、输出格式的标签，按标签配额生成[^instr-data-synth]。
- **答案校验四类手段**：规则校验（格式合法性、代码可运行、数学答案可被解析器验证、引用是否存在）、模型校验（另一模型或同一模型不同提示做评审，分为正确/部分正确/错误）、一致性校验（多次采样看答案是否收敛，分歧大的样本降权）、人工抽检（按任务类型分层抽样估计错误率）[^instr-data-synth]。
- **性价比经验**：「生成用强模型、校验用规则加弱模型」性价比最高；让强模型既生成又自评容易产生自我肯定的偏差[^instr-data-synth]。
- **去污染**：被列为流程中最容易被跳过、后果最严重的一步；做法包括归一化后的精确匹配与词面重叠检测、基于嵌入向量的语义近似检测（阈值按任务调）、双向检查（评测题是否进训练集 / 训练集是否被评测集覆盖）、保留污染报告（检测方法、阈值、命中数量）[^instr-data-synth]。同时提醒去污染会误删合法样本，边界命中应人工复核而非一刀切[^instr-data-synth]。
- **多样性控制**：任务类型配额（抽取、分类、改写、多轮、代码、拒答）、难度分层（比例可参考模型当前通过率，保留一部分刚好在能力边缘的样本）、长度分布、语言与风格多样化[^instr-data-synth]。
- **实践建议**：先小规模试跑几百条，人工评估错误率与多样性再放量；把「合成脚本、过滤规则、污染报告」一起版本化；合成数据必须与真实人工数据混合使用[^instr-data-synth]。
- **延伸阅读**：Self-Instruct、WizardLM、Magpie、AlpaGasus、Deduplicating Training Data Makes Language Models Better[^instr-data-synth]。

## 没讲什么

- 未给出任何具体阈值数值（如语义近似检测的相似度阈值、难度分层比例、各任务类型的配额百分比），原文只说明「阈值按任务调」「比例可参考模型当前通过率」[^instr-data-synth]。
- 未给出具体模型型号、参数量、训练超参或数据规模的确切数字，仅以「数万到数十万条」「几百条」这类量级表述出现[^instr-data-synth]。
- 未提供可直接执行的脚本、代码实现或工具链名称[^instr-data-synth]。
- 未讨论合成数据在具体评测基准上的实测收益对比[^instr-data-synth]。

# 相关页面

- [合成数据](../concept/synthetic-data.md)：本资料所述管线的概念背景。
- [评测集去污染](../concept/benchmark-decontamination.md)：对应本资料「去污染」一节。
- [SFT 数据质量](../concept/sft-data-quality.md)：对应答案校验、多样性控制与难度分布。
- [指令数据合成检查清单](../procedure/instruction-data-synthesis-checklist.md)：把本资料的管线与建议落成可执行步骤。

[^instr-data-synth]: 29-posttrain-data-synthesis.md（`/raw/29-posttrain-data-synthesis.md`）
