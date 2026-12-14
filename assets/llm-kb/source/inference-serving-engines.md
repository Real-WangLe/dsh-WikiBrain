---
type: Source
title: 推理引擎：vLLM、SGLang、TensorRT-LLM 的取舍（资料摘要）
description: 一份讲推理引擎定位与取舍的资料：三个引擎的强项与代价、连续批处理/分页 KV/前缀缓存三项公共底座、CUDA Graph 与算子融合、选型清单与三个常见误区。
tags:
  - 推理引擎
  - vLLM
  - SGLang
  - TensorRT-LLM
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:49:05+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:37+08:00
x-wiki-brain-content-hash: sha256:e5c3fccea604f2eb9e0fffb7fa38ee66802a29893085c4d67b14e606afa08ba3
sources:
  - id: infer-serving-engines
    resource: /raw/31-infer-serving-engines.md
    title: 31-infer-serving-engines.md
---

# 推理引擎：vLLM、SGLang、TensorRT-LLM 的取舍（资料摘要）

# 资料信息

本页是对原始资料《推理引擎：vLLM、SGLang、TensorRT-LLM 的取舍》的摘要，原文文件为 `/raw/31-infer-serving-engines.md`[^infer-serving-engines]。

原文把推理引擎（serving engine）定义为介于模型权重与线上接口之间的一层软件，职责包括：把请求排进批次、管理 KV cache、挑选 attention 与矩阵乘的 kernel、把 token 流式吐回客户端[^infer-serving-engines]。原文强调同一模型换一个引擎，吞吐差两三倍、尾延迟差一个数量级都很常见，因此它是部署成本里最容易被低估、也最难事后替换的组件[^infer-serving-engines]。

原文未给出作者、版本号与生效日期。

# 覆盖范围

## 讲了什么

- **三个引擎的定位与取舍**：vLLM 强在模型覆盖、生态与易上手，代价是抽象层多、极端场景要自己改调度或写 kernel；SGLang 强在前缀复用（RadixAttention）与结构化输出（压缩有限状态机），代价是生态相对小；TensorRT-LLM 走 NVIDIA 官方路线，离线编译 + 算子融合 + in-flight batching，单卡性能上限通常最高，代价是编译耗时长、模型与硬件版本耦合紧、二次开发成本高。硬件面上 vLLM 对 NVIDIA/AMD/CPU 都有路径，SGLang 以 NVIDIA 为主，TensorRT-LLM 仅 NVIDIA[^infer-serving-engines]。详见 [推理引擎取舍](../concept/inference-serving-engine-tradeoffs.md)。
- **三项公共底座**：连续批处理以「每一步」为调度单位，请求生成完即退出、新请求下一步补入，避免批内长请求导致 GPU 空转（见 [连续批处理](../concept/continuous-batching.md)）；PagedAttention 把 KV cache 切成固定大小块、用块表做逻辑到物理映射，把显存浪费从「按最大长度预分配」压到「最后一块的内部碎片」（见 [分页注意力](../concept/paged-attention.md)）；前缀缓存对 token 前缀分块哈希，命中即复用已有 KV、跳过这段 prefill（见 [前缀缓存](../concept/prefix-caching.md)）[^infer-serving-engines]。
- **编译与图优化**：decode 阶段每步只做几十微秒的计算，kernel launch 开销占比很高，主流引擎用 CUDA Graph 把一步 decode 的整串 kernel 捕获重放；难点在动态 shape，实践中要按桶 padding 或维护多张图，prefill 因形状差异过大通常不捕获。其余工作包括算子融合（RMSNorm 与残差、QKV 投影合并、RoPE 融合、采样融合）、attention 后端切换（FlashAttention、分页专用 kernel）与低精度 GEMM 路径（见 [CUDA Graph 与算子融合](../concept/cuda-graph-and-kernel-fusion.md)）[^infer-serving-engines]。
- **选型清单**：依次看模型支持（MoE、MLA、混合线性注意力、多模态等新架构的上线速度）、硬件、运维（镜像与依赖、K8s 集成、指标导出、灰度与回滚、编译缓存的构建与分发成本）、负载形态；结论是前缀重合高选 SGLang、追求单卡极限选 TensorRT-LLM、多模型混部与快速迭代选 vLLM（见 [推理引擎选型流程](../procedure/serving-engine-selection.md)）[^infer-serving-engines]。
- **三个常见误区**：拿厂商 benchmark 数字直接做容量规划；只看 tokens/s 不看首 token 延迟（TTFT）与 P99；以为换引擎能解决一切（量化方案、批上限、前缀缓存命中率对成本的影响往往更大）。稳妥做法是用自己的流量分布做 A/B 压测、统一指标口径后再决策，并保留随时切回的能力（见 [服务化压测的常见陷阱](../concept/serving-benchmark-pitfalls.md)）[^infer-serving-engines]。

## 没讲什么

- 原文未给出任何具体吞吐、延迟、显存占用的实测数值，也未给出各引擎的版本号与配置参数[^infer-serving-engines]。
- 原文未给出各引擎的部署步骤、编译命令或参数调优细节，只到「选型维度」这一层[^infer-serving-engines]。
- 原文的「延伸阅读」只列了 PagedAttention、SGLang、Orca、FlashAttention 与 TensorRT-LLM 官方文档五个条目，未展开其中内容[^infer-serving-engines]。

[^infer-serving-engines]: 31-infer-serving-engines.md（/raw/31-infer-serving-engines.md）
