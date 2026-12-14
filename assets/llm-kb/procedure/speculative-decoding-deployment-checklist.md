---
type: Procedure
title: 投机解码上线评估与监控检查清单
description: 按任务接受率分布、批大小、P99 延迟、显存与批上限、精度一致性和 KV 回滚逐项评估，并在线监控接受率漂移与开关切换。
tags:
  - 投机解码
  - 推理加速
  - 上线评估
  - 监控
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:57:06+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:53+08:00
x-wiki-brain-content-hash: sha256:38c1a75b181b9f40dcf6d9a48f13588e9b5b4ab3a2bf234e8981f1132db42848
sources:
  - id: spec-decoding
    resource: /raw/33-infer-speculative-decoding.md
    title: 33-infer-speculative-decoding.md
---

# 投机解码上线评估与监控检查清单

# 适用条件

- 用于判断某个推理服务是否值得引入投机解码（独立草稿模型、Medusa、EAGLE 或检索式草稿等），以及上线后该盯哪些指标[^spec-decoding]。
- 前提是 decode 阶段处于显存带宽受限、batch 较小的状态，算力有闲置；batch 增大后算力饱和，验证本身要花时间，收益递减甚至可能为负[^spec-decoding]。
- 建议先读过 [投机解码](../concept/speculative-decoding.md) 的基本流程与加速比公式，再按本清单逐项核对。

# 步骤

1. 确认正确性实现走的是拒绝采样：对草稿 token x 以 min(1, p(x)/q(x)) 的概率接受，拒绝时从权重为 max(0, p−q) 并归一化的残差分布重新采样；若流程里加了贪心截断、top-k 截断或温度缩放，无偏性需要重新推导[^spec-decoding]。详见 [投机解码的拒绝采样](../concept/speculative-decoding-rejection-sampling.md)。
2. 选定草稿方案并核对分词器一致性：独立小模型要求与目标模型分词器一致，否则要做对齐，既麻烦又掉接受率；Medusa 在目标模型最后一层挂多个解码头，不需要单独草稿模型，代价是要训练这些头且树验证带来额外计算与显存；EAGLE 在特征层做草稿，同等草稿长度下接受率通常更高[^spec-decoding]。见 [投机解码草稿方案](../concept/speculative-decoding-draft-architectures.md)。
3. 按任务类型分别统计接受率分布：代码、数学、闲聊、结构化输出分开测，不要只看平均加速比[^spec-decoding]。
4. 记录每轮平均接受长度与草稿的相对成本，用「平均接受长度 ÷ (1 + 草稿的相对成本)」估算加速比；理论上限是每轮 1 + γ 个 token，实际通常落在每轮两到四个[^spec-decoding]。
5. 核对批大小与并发形态：低延迟、低并发场景收益最大，高吞吐批处理场景收益可能为负[^spec-decoding]。
6. 测 P99 延迟而不只是平均延迟：长尾请求接受率低，多付了草稿成本却没省下验证时间，常见现象是平均延迟明显下降但 P99 反而变差[^spec-decoding]。评测方法上的坑见 [服务性能评测常见陷阱](../concept/serving-benchmark-pitfalls.md)。
7. 检查显存与批上限：确认开启后显存是否够、批上限是否被迫下调[^spec-decoding]。
8. 核对 KV 回滚：被拒绝 token 对应的 KV 必须丢弃或回滚，块表要能截断到接受长度，否则后续 attention 会读到脏数据[^spec-decoding]。见 [KV 缓存](../concept/kv-cache.md)。
9. 核对与 CUDA Graph 的兼容性：树状 attention、KV 回滚与 CUDA Graph 的兼容性都会吃掉一部分理论收益[^spec-decoding]。见 [CUDA Graph 与算子融合](../concept/cuda-graph-and-kernel-fusion.md)。
10. 若与量化叠加，草稿与目标必须使用一致的精度策略，否则接受率会异常下降，这是混合精度部署里很隐蔽的一类问题[^spec-decoding]。对照 [低精度迁移检查清单](../procedure/low-precision-migration-checklist.md)。
11. 上线后在线监控接受率漂移：接受率随 prompt 分布漂移，不能离线估完就一直用，需要支持按流量切换开关[^spec-decoding]。

# 注意

- 不要把投机解码当成「免费加速」：它用算力换算力，在算力已经饱和的部署里没有空间[^spec-decoding]。
- 采样参数：top-k 与 top-p 会破坏无偏性，若要保留必须相应修正采样过程，很多实现干脆限制在温度采样或贪心模式下使用[^spec-decoding]。
- 硬件：算力与带宽之比较高的加速卡收益更明显[^spec-decoding]。
- 原文未给出具体的接受率阈值、P99 劣化容忍度、显存余量或批上限数值，落地时需按自身服务实测确定[^spec-decoding]。

[^spec-decoding]: 33-infer-speculative-decoding.md（投机解码：草稿模型、Medusa 与 EAGLE）
