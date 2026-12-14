---
type: Procedure
title: 预训练代理指标监控与评测成本控制
description: 固定提示模板、样本子集与解码参数组成评测小抄，按领域记录验证困惑度与小型任务成功率，并用采样、分层频率与排队控制评测算力。
tags:
  - 预训练
  - 评测
  - 代理指标
  - 成本控制
  - 检查点
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:23:58+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:35+08:00
x-wiki-brain-content-hash: sha256:7bd96010293d4c242e6831b8bae13be784415d6c35779e5f98e365eb67986750
sources:
  - id: pretrain-checkpoint-eval
    resource: /raw/20-pretrain-checkpoint-eval.md
    title: 20-pretrain-checkpoint-eval.md
---

# 预训练代理指标监控与评测成本控制

# 适用条件

- 预训练是长周期、高成本、不可逆的工程，需要在训练中途获得「看得见」的信号，而不是等跑完才发现方向错了[^pretrain-checkpoint-eval]。
- 中途评测的定位是「发现异常」而非「预测终点」，它更适合回答「这一版数据配方有没有让某类能力掉下去」[^pretrain-checkpoint-eval]。
- 需要高频、便宜、方差可控的评测信号，且评测与训练会争抢算力时适用本流程[^pretrain-checkpoint-eval]。
- 本流程只覆盖评测侧的组织方式；检查点写入、分片一致性与恢复演练属于配套基础设施，背景见 [预训练检查点与早期评测](../source/pretrain-checkpoint-eval.md)[^pretrain-checkpoint-eval]。

# 步骤

1. 固定一份「评测小抄」：固定的提示模板、固定的样本子集、固定的解码参数，每次只换模型；任何改动都在这份小抄上对比，避免「换了评测脚本导致分数跳变」的假信号[^pretrain-checkpoint-eval]。
2. 选定一组便宜、稳定、与目标能力相关的代理指标：固定子集的验证困惑度（按领域拆分）、小规模上下文学习准确率、短代码补全的通过率、简单算术与格式遵循的成功率；这些任务样本少、方差可控，适合高频跑[^pretrain-checkpoint-eval]。
3. 同时记录每个领域的 loss：总 loss 平稳而某一领域突然抬升，通常意味着配比或数据源出了问题[^pretrain-checkpoint-eval]。
4. 采样而非全量：每个基准取固定子集，不跑完整测试集[^pretrain-checkpoint-eval]。
5. 分层频率：便宜的代理任务每几百步跑一次，完整 benchmark 只在里程碑跑[^pretrain-checkpoint-eval]。
6. 并行化：评测与训练抢卡时，宁可让评测排队，也不要打断训练[^pretrain-checkpoint-eval]。
7. 把「是否继续训练」的决策点提前写清楚：例如某代理指标连续若干次评测低于基线、或某领域验证损失异常上升，就触发人工复核；判断标准前置，避免在曲线不好看时凭情绪决定停或不停[^pretrain-checkpoint-eval]。
8. 评测的算力占比应控制在个位数百分比，由上述采样、分层频率与并行化三件事共同保证[^pretrain-checkpoint-eval]。

# 注意

- few-shot 波动大：小样本评测对提示格式、示例顺序、解码参数极其敏感，同一检查点在两次评测间可能差出好几个百分点，这种差异往往大于真实进步；因此小抄必须固定，否则无法区分噪声与进步[^pretrain-checkpoint-eval]。详见 [中途评测的局限](../concept/midtraining-evaluation-limits.md)。
- 基准污染：训练语料里若混入了测试题，分数会虚高且随训练单调上升，看起来「能力在增长」，其实是在背诵；代理指标出现单调抬升时要先排除污染[^pretrain-checkpoint-eval]。详见 [基准污染](../concept/benchmark-decontamination.md)。
- 能力涌现的非线性：某些能力在某个规模或某个训练阶段突然出现，用早期检查点的曲线去外推，很容易得出「永远不会具备」的错误结论[^pretrain-checkpoint-eval]。
- 代理指标只用于发现异常，不要用它的曲线预测终点能力[^pretrain-checkpoint-eval]。
- 评测依赖可用的检查点：写入必须异步、要有原子性保证（先写临时目录、校验通过后再改名），并定期在空闲资源上真实恢复一次、跑上几百步确认 loss 与原始曲线贴合；没演练过的备份等于没有备份[^pretrain-checkpoint-eval]。恢复与并行度变更后的可用性验证可参考 [分布式训练冒烟测试](../procedure/distributed-training-smoke-test.md)。

[^pretrain-checkpoint-eval]: 20-pretrain-checkpoint-eval.md，《预训练过程中的检查点与早期评测》「检查点策略」「中途评测的局限」「用小规模代理任务监控」「成本控制」各节。
