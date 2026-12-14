---
type: Source
title: 分布式训练：数据/张量/流水并行与 ZeRO、FSDP（资料摘要）
description: 一份讲大模型分布式训练并行切分、ZeRO/FSDP 显存分片、3D 并行通信瓶颈、通信计算重叠与常见故障的资料。
tags:
  - 分布式训练
  - 并行策略
  - 显存优化
  - 通信瓶颈
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:50:24+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:27+08:00
x-wiki-brain-content-hash: sha256:d7bb81e27ef9b3c3fddfd352ad51dd167760eec834c63f3e438f80fb2be0fa62
sources:
  - id: dist-train
    resource: /raw/13-pretrain-distributed.md
    title: 13-pretrain-distributed.md
---

# 分布式训练：数据/张量/流水并行与 ZeRO、FSDP（资料摘要）

# 资料信息

- 原始文件：`/raw/13-pretrain-distributed.md`，标题《分布式训练：数据/张量/流水并行与 ZeRO、FSDP》[^dist-train]
- 版本号、作者、生效日期：原文未给出[^dist-train]
- 资料定位：面向大模型预训练场景的并行策略与工程实践综述，强调「在给定互联带宽下，用尽量少的通信把算力吃满」，而不是「能不能跑」[^dist-train]

# 覆盖范围

## 讲了什么

- **三种切分方式**：数据并行（DP）切 batch、每卡持有完整模型副本并对梯度做 all-reduce；张量并行（TP）切单层内矩阵乘、每层都要通信、通常限制在单机 NVLink 内；流水并行（PP）切层、阶段间只传激活值，存在「气泡」，用 micro-batch 与 1F1B 类调度缓解[^dist-train]。详见 [并行切分策略（DP/TP/PP）](../concept/parallelism-strategies.md)。
- **ZeRO 与 FSDP**：ZeRO 三阶段依次切优化器状态、梯度、参数；第三阶段每步 all-gather 参数、用完即弃，通信量明显上升；PyTorch FSDP 大体对应 ZeRO-3 思路，前向/反向按需 all-gather，反向结束用 reduce-scatter 归还梯度[^dist-train]。详见 [ZeRO 与 FSDP 显存分片](../concept/zero-fsdp.md)。
- **3D 并行与通信瓶颈**：机内 TP、跨机 PP、最外层 DP 的组合；瓶颈来自集合通信的规模效应（all-reduce 耗时随参与者数量增长，跨机 IB 带宽比 NVLink 低一个数量级左右）与并行度组合和模型形状不匹配导致的「切不干净」余数或负载不均[^dist-train]。详见 [3D 并行与通信瓶颈](../concept/3d-parallelism-and-communication.md)。
- **通信与计算重叠**：梯度分桶、FSDP 参数预取、PP 的 1F1B 调度；并提到专家并行（EP）用于 MoE，靠 all-to-all 路由 token，通信量随路由比例与专家数上升[^dist-train]。详见 [通信与计算重叠](../concept/communication-computation-overlap.md)。
- **常见故障**：straggler（降频、显存换页、数据加载慢导致周期性卡顿）、OOM（多因序列变长、micro-batch 变大或激活未重计算）、checkpoint 一致性（分片保存须与并行拓扑严格对应，拓扑变化需 reshard 工具，并保存优化器状态与数据加载器位置）[^dist-train]。详见 [分布式训练常见故障](../concept/distributed-training-failures.md)。
- **实践建议**：先用小规模跑通「保存—杀进程—恢复—loss 连续」链路再放大规模；把每步通信时间、显存峰值、模型浮点利用率（MFU）打进监控[^dist-train]。对应流程见 [分布式训练冒烟测试流程](../procedure/distributed-training-smoke-test.md)。

## 没讲什么

- 未给出任何具体阈值、带宽数值、显存容量、卡数上限或版本号；文中只有「掉到个位数」「低一个数量级左右」这类定性描述[^dist-train]。
- 未给出具体框架的配置参数、代码示例或命令行，也未给出各并行策略的推荐取值表[^dist-train]。
- 未涉及训练以外的推理部署、也未讨论具体集群的拓扑与网络配置细节[^dist-train]。

## 延伸阅读（原文列出）

- ZeRO: Memory Optimizations Toward Training Trillion Parameter Models[^dist-train]
- PyTorch Fully Sharded Data Parallel（FSDP）官方文档[^dist-train]
- Megatron-LM: Training Multi-Billion Parameter Language Models Using Model Parallelism[^dist-train]
- Efficient Large-Scale Language Model Training on GPU Clusters Using Megatron-LM[^dist-train]

[^dist-train]: 13-pretrain-distributed.md（《分布式训练：数据/张量/流水并行与 ZeRO、FSDP》）
