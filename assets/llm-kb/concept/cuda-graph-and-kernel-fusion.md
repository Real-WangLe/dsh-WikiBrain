---
type: Concept
title: CUDA Graph 捕获与算子融合
description: decode 每步计算极短、kernel launch 开销占比高，用 CUDA Graph 捕获整串 kernel 重放，并配合算子融合与 attention 后端切换；难点在批大小与序列长度每步变化的动态 shape，并补充投机解码树验证与 CUDA Graph 的兼容性代价。
tags:
  - 推理引擎
  - CUDA Graph
  - 算子融合
  - 图优化
  - decode
  - 投机解码
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:49:05+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:57:06+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:55:31+08:00
x-wiki-brain-content-hash: sha256:c87b395f2b03026fc8b42c1d2987e33c0e29ce2f86b219b493d1b74e919607e8
sources:
  - id: spec-decoding
    resource: /raw/33-infer-speculative-decoding.md
    title: 33-infer-speculative-decoding.md
  - id: infer-serving-engines
    resource: /raw/31-infer-serving-engines.md
    title: 31-infer-serving-engines.md
---

# CUDA Graph 捕获与算子融合

## 现象

decode 阶段每一步只做几十微秒的计算，kernel launch 的 CPU 侧开销在这点计算量面前占比很高，于是 GPU 常常在等 CPU 把下一串 kernel 发下来[^infer-serving-engines]。表现是：单请求延迟看着正常，但并发一上来吞吐上不去、GPU 利用率偏低，加机器收益不明显。

主流引擎对此的通用做法是用 CUDA Graph 把「一步 decode」的整串 kernel 捕获成一张图，之后每步直接重放，把 CPU 侧调度开销压下去[^infer-serving-engines]。

同一块闲置算力也是投机解码的立足点：batch 较小时 decode 是纯带宽受限，瓶颈在显存带宽而不是浮点算力，所以图优化与投机解码常常被同时打开，两者的收益与代价也会互相牵制[^spec-decoding]。

## 可能原因

- **动态 shape 挡住捕获**：批大小与序列长度每步都在变，形状不固定就无法直接捕获一张通用图；实践中要按桶 padding，或者维护多张图分别对应不同形状档位[^infer-serving-engines]。
- **prefill 形状差异过大**：prefill 的输入长度分布远比 decode 分散，通常不做捕获，只对 decode 做图优化[^infer-serving-engines]。
- **未做算子融合**：RMSNorm 与残差、QKV 投影合并、旋转位置编码 RoPE 融合、采样融合这些融合项没开，kernel 数量多、launch 次数多，图捕获的收益也被摊薄[^infer-serving-engines]。
- **attention 后端没切对**：没有走 FlashAttention 或分页专用 kernel，attention 段落的形状与访存模式不理想[^infer-serving-engines]。
- **低精度 GEMM 路径未启用**：低精度 GEMM 是同一批图优化里的组成部分，缺了它整体收益打折[^infer-serving-engines]。
- **投机解码的树状验证引入新的动态形状**：每轮草稿长度 γ 与被接受的前缀长度逐轮不同，Medusa 一类方案还要用树状 attention 一次验证多条路径，树验证本身带来额外计算与显存，与 CUDA Graph 的兼容性也会吃掉一部分理论收益[^spec-decoding]。

这些优化的共同前提是「形状稳定」，所以引擎的很多设计取舍，本质是在为编译期优化换取可预测的形状[^infer-serving-engines]。

## 排查入口

1. 先确认引擎是否已启用 CUDA Graph 重放 decode 步；未启用时优先打开，再谈其他调优[^infer-serving-engines]。
2. 检查形状档位设计：是按桶 padding 还是维护多张图，档位是否覆盖线上真实的批大小与序列长度分布[^infer-serving-engines]。
3. 确认 prefill 是否被误纳入捕获范围；形状差异过大时通常不捕获[^infer-serving-engines]。
4. 逐项核对算子融合开关：RMSNorm 与残差、QKV 投影合并、RoPE 融合、采样融合[^infer-serving-engines]。
5. 核对 attention 后端与低精度 GEMM 路径是否与当前硬件、精度匹配，参见 [FlashAttention](../concept/flash-attention.md)[^infer-serving-engines]。
6. 若同时开启投机解码，单独核对树状验证与 CUDA Graph 的兼容性代价，并确认被拒绝 token 的 KV 回滚、块表截断到接受长度这两件事在固定形状的图里仍然成立，否则后续 attention 会读到脏数据；机制见 [投机解码：草稿模型、Medusa 与 EAGLE](../concept/speculative-decoding.md)，逐项核对见 [投机解码部署检查清单](../procedure/speculative-decoding-deployment-checklist.md)[^spec-decoding]。
7. 图优化属于引擎内部机制，选型层面的整体取舍见 [推理引擎：vLLM、SGLang、TensorRT-LLM 的取舍](../source/inference-serving-engines.md)[^infer-serving-engines]。

[^infer-serving-engines]: 31-infer-serving-engines.md，「编译与图优化」一节
[^spec-decoding]: 33-infer-speculative-decoding.md，「基本流程」「收益条件」「工程注意」三节
