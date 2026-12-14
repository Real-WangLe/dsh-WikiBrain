---
type: Source
title: token 预算与训练成本估算（资料摘要）
description: 一份讲预训练 token 预算与训练成本估算的资料：6ND 算力近似、每参数约 16 字节显存、MFU 与工期估算、失败重启预留、口径换算与预算分配。
tags:
  - 训练成本
  - token预算
  - 算力估算
  - 显存估算
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:12:20+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:32+08:00
x-wiki-brain-content-hash: sha256:4e5b5fbed2874eb1b3bc94c381ef78738bfc84491a4244a25815c16d2dfc00fa
sources:
  - id: token-budget
    resource: /raw/18-pretrain-token-budget.md
    title: 18-pretrain-token-budget.md
---

# token 预算与训练成本估算（资料摘要）

# 资料信息

- 原始文件：`/raw/18-pretrain-token-budget.md`，标题《token 预算与训练成本估算》[^token-budget]
- 版本、作者、生效日期：原文未给出[^token-budget]
- 定位：面向立项阶段的粗算方法，强调「写代码之前判断方案是否可行、瓶颈在哪」[^token-budget]

# 覆盖范围

## 讲了什么

- **算力近似**：含 N 个参数、训练 D 个 token 的稠密模型，前向约 2ND FLOPs、反向约 4ND，合计 `C ≈ 6 · N · D`；该式忽略注意力在长序列下的 O(L²) 项与词表投影开销，序列越长、词表越大实际值越高[^token-budget]
- **重计算与 MoE 的修正**：开启激活重计算后反向要多算一次前向，系数从 6 抬到接近 8；选择性重计算只重算注意力块，代价介于两者之间；混合专家模型按激活参数量而非总参数量计算主算力，但路由与 all-to-all 通信额外消耗时间[^token-budget]
- **显存构成**：混合精度 + Adam 下每参数状态约为 BF16 权重 2 字节、BF16 梯度 2 字节、FP32 主权重 4 字节、Adam 一阶与二阶矩各 4 字节，合计约 16 字节；70B 模型仅状态就接近 1.1 TB，必然要分片[^token-budget]
- **激活与并行**：激活值随 batch × 序列长度 × 层数 × 隐藏维度增长，是长序列训练的主要压力来源；激活重计算通常能把激活占用降一个数量级，序列并行、张量并行则把激活也切开；估算顺序是先算状态占用，再给激活留出与状态同量级甚至更多的余量，最后才谈利用率[^token-budget]
- **时间与 MFU**：总 FLOPs 除以「卡数 × 单卡峰值 × 有效利用率」即训练时长；MFU 在通信与重计算良好的配置下常见为三到五成，长序列、跨机带宽差、频繁 checkpoint 都会把它压低；实用检查是算出理论最短时间后乘以二到三倍作为工期估计[^token-budget]
- **失败重启预留**：大规模训练中节点故障是常态，从检查点回滚会重复计算若干步，工程上通常按总时长的百分之十上下预留[^token-budget]
- **口径与换算**：算力用 FLOPs 而硬件规格常写 TFLOPS（每秒万亿次），换算要乘时间；显存写 GB 还是 GiB 差百分之七；token 数是语料总量还是实际被采样次数（多 epoch 时不同）；参数量算不算嵌入层与词表投影，在几亿参数的小模型上差别可达一成；建议把口径、换算与假设写在同一张表里以便第三方复算[^token-budget]
- **预算分配**：粗分数据准备、训练、评测与调参、后训练四块；数据准备常被低估，算力上体现为反复的小规模消融；评测与后训练算力占比通常远小于预训练，却决定最终可用性，不该压缩到无法做有效实验的程度[^token-budget]
- **规划建议**：先用小规模模型把数据配方与超参定下来，再按缩放定律外推大模型预算；把参数量、token 数、卡数、MFU、单价等每一项都写成可复算的式子[^token-budget]

## 没讲什么

- 未给出任何具体硬件型号、单卡峰值算力数值、单价或货币金额，成本只到「可复算的式子」这一层[^token-budget]
- 未给出缩放定律的具体拟合系数或计算最优 token/参数比，只指向延伸阅读中的 Scaling Laws 与 Chinchilla 类文献[^token-budget]
- 未给出并行策略的具体切分参数、通信量公式或 checkpoint 间隔取值[^token-budget]
- 未涉及推理成本、数据版权与合规成本[^token-budget]

# 关联页面

- 算力、显存、时间三块近似的汇总口径见 [训练成本估算](../concept/training-cost-estimation.md)
- 先小模型定配方、再按缩放定律外推的预算流程见 [缩放定律与预算规划](../procedure/scaling-law-budget-planning.md)
- 每参数约 16 字节的状态构成来自混合精度 + Adam 的优化器状态，见 [混合精度训练](../concept/mixed-precision-training.md)
- 70B 模型状态接近 1.1 TB「必然要分片」，对应 [ZeRO 与 FSDP](../concept/zero-fsdp.md)
- 节点故障是常态、需按总时长百分之十上下预留，对应 [分布式训练常见故障](../concept/distributed-training-failures.md)
- 小规模消融与配置验证可参照 [分布式训练冒烟测试](../procedure/distributed-training-smoke-test.md)

[^token-budget]: 18-pretrain-token-budget.md《token 预算与训练成本估算》全文（算力近似、显存构成、时间与并行效率、口径与换算、预算怎么分配、延伸阅读各节）
