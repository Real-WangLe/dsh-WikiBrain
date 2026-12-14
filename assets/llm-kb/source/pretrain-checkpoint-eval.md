---
type: Source
title: 预训练过程中的检查点与早期评测（资料摘要）
description: 一份讲预训练检查点策略、中途评测局限、小规模代理指标与评测成本控制的资料。
tags:
  - 预训练
  - 检查点
  - 评测
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:23:58+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:50+08:00
x-wiki-brain-content-hash: sha256:6fc607a1639d081ae4225c8c330c4c0e2af68e99365ab25301f63e433e925538
sources:
  - id: pretrain-checkpoint-eval
    resource: /raw/20-pretrain-checkpoint-eval.md
    title: 20-pretrain-checkpoint-eval.md
---

# 预训练过程中的检查点与早期评测（资料摘要）

# 资料信息

- 资料标题：预训练过程中的检查点与早期评测[^pretrain-checkpoint-eval]
- 原始文件：`/raw/20-pretrain-checkpoint-eval.md`[^pretrain-checkpoint-eval]
- 版本、作者、生效日期：原文未给出[^pretrain-checkpoint-eval]
- 定位：把预训练视为长周期、高成本、不可逆的工程，用检查点保证「能回得去」、用早期评测提供「看得见」的信号，从而把一次豪赌变成可管理的迭代过程[^pretrain-checkpoint-eval]

# 覆盖范围

## 讲了什么

**检查点策略。** 频率上要权衡单次写入耗时、可容忍的损失步数、存储成本三件事；常见做法是按步数（如每几百到几千步）与按时间（如每小时）双触发，保留最近若干个滚动快照，外加若干里程碑快照长期保留。写入必须异步：先把状态拷到主机内存或本地高速盘，再由后台线程写远端存储，否则一次同步写盘会让整个集群空转几十秒[^pretrain-checkpoint-eval]。

**分片与一致性。** 分片检查点与张量并行、流水并行的布局强绑定，恢复时若并行度变了就读不出来，需要专门的分片重映射（reshard）工具，完全分片数据并行（Fully Sharded Data Parallel, FSDP）、Megatron 一类框架都自带这类能力。要保存的不只是参数：优化器状态、学习率调度器的位置、数据加载器的采样位置与随机数状态，缺一项就无法做到「恢复后曲线连续」。写入过程本身也可能被中断，因此要有原子性保证——先写临时目录、校验通过后再改名，避免留下半个分片[^pretrain-checkpoint-eval]。

**恢复演练。** 原文称这是被普遍省略但最该做的一步：定期在空闲资源上真实恢复一次、跑上几百步，确认 loss 与原始曲线贴合；没演练过的备份等于没有备份[^pretrain-checkpoint-eval]。

**中途评测的局限。** 原文列出三个系统性陷阱：few-shot 波动大（小样本评测对提示格式、示例顺序、解码参数极其敏感，同一检查点在两次评测间可能差出好几个百分点，往往大于真实进步）；基准污染（训练语料混入测试题会让分数虚高且随训练单调上升）；能力涌现的非线性（某些能力在某个规模或训练阶段突然出现，用早期检查点曲线外推容易得出「永远不会具备」的错误结论）。因此中途评测的定位应是「发现异常」而非「预测终点」[^pretrain-checkpoint-eval]。

**小规模代理任务。** 比跑完整 benchmark 更实用的是一组便宜、稳定、与目标能力相关的代理指标：固定子集的验证困惑度（按领域拆分）、小规模上下文学习准确率、短代码补全的通过率、简单算术与格式遵循的成功率。做法是固定一份「评测小抄」——固定的提示模板、固定的样本子集、固定的解码参数，每次只换模型；同时记录每个领域的 loss，因为总 loss 平稳而某一领域突然抬升，通常意味着配比或数据源出了问题[^pretrain-checkpoint-eval]。

**成本控制。** 评测的算力占比应控制在个位数百分比，靠三件事实现：采样而非全量（每个基准取固定子集）、分层频率（便宜的代理任务每几百步跑，完整 benchmark 只在里程碑跑）、并行化（评测与训练抢卡时，宁可让评测排队，也不要打断训练）。原文还建议把「是否继续训练」的决策点提前写清楚，例如某代理指标连续若干次评测低于基线、或某领域验证损失异常上升，就触发人工复核[^pretrain-checkpoint-eval]。

## 没讲什么

- 未给出具体的检查点步数间隔、保留份数、存储容量等数值，只给出「每几百到几千步」「每小时」这类量级描述[^pretrain-checkpoint-eval]。
- 未给出代理指标的具体样本量、阈值或基线定义方式，只说明「连续若干次评测低于基线」应触发人工复核[^pretrain-checkpoint-eval]。
- 未涉及具体框架的安装、配置参数与命令行用法，仅点名 FSDP、Megatron 具备分片重映射能力[^pretrain-checkpoint-eval]。
- 未给出评测算力占比的具体百分比，只写「个位数百分比」[^pretrain-checkpoint-eval]。

## 关联页面

- 检查点写入与恢复的实操验证，见 [分布式训练冒烟测试](../procedure/distributed-training-smoke-test.md)[^pretrain-checkpoint-eval]。
- 分片、并行度变化导致的恢复失败等故障归类，见 [分布式训练常见故障](../concept/distributed-training-failures.md)[^pretrain-checkpoint-eval]。
- 中途评测为何不能外推终点，见 [中途评测的局限](../concept/midtraining-evaluation-limits.md)[^pretrain-checkpoint-eval]。
- 「评测小抄」与分层频率的落地做法，见 [预训练代理评测流程](../procedure/pretraining-proxy-evaluation.md)[^pretrain-checkpoint-eval]。

[^pretrain-checkpoint-eval]: 20-pretrain-checkpoint-eval.md（`/raw/20-pretrain-checkpoint-eval.md`）
