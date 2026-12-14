---
type: Source
title: vLLM：开源推理引擎与 PagedAttention 的出处（资料摘要）
description: 一份讲 vLLM 的由来、分页 KV 与连续批处理两项核心机制、前缀缓存与抢占、启动参数边界，以及与 TensorRT-LLM、SGLang、TGI 取舍的资料。
tags:
  - vLLM
  - 推理服务
  - PagedAttention
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T14:51:47+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T15:17:17+08:00
x-wiki-brain-content-hash: sha256:8230d045622f05460ddbfcf236cfc5a376fde0bd304570a1b07ea02134a9f542
sources:
  - id: vllm-engine
    resource: /raw/81-entity-vllm.md
    title: 81-entity-vllm.md
---

# vLLM：开源推理引擎与 PagedAttention 的出处（资料摘要）

## 资料信息

- 原始文件：`/raw/81-entity-vllm.md`，标题《vLLM：开源推理引擎与 PagedAttention 的出处》[^vllm-engine]
- 版本、作者、生效日期：原文未给出[^vllm-engine]
- 资料性质：一份围绕 vLLM 的综述性资料，覆盖它的由来与定位、要解决的两个问题、三项核心机制、启动参数边界、代价，以及与同类引擎的取舍[^vllm-engine]

## 覆盖范围

### 讲了什么

- **由来与定位**：vLLM 是面向大模型推理与服务的开源引擎，2023 年由加州大学伯克利分校的研究团队提出，最初目的是验证 PagedAttention 这套显存管理方案能否把服务吞吐拉起来，随后演化为社区共建的通用框架；它提供 OpenAI 兼容接口，同一套代码可加载数十种模型结构，支持张量并行、量化与多模态输入[^vllm-engine]。实体信息见 [vLLM](../entity/vllm.md)。
- **两个待解问题**：一是显存碎片——早期实现按请求的最大可能长度一次性预留连续显存，而输出长度事先不可知，实测里真正用于存放 KV 的显存常常不到分配量的一半，而 KV 恰好是并发上限的决定因素；二是吞吐——静态批处理要求一批请求同进同出，实际被最慢的那条拖住，解码阶段本就受显存带宽限制[^vllm-engine]。
- **核心机制三条**：分页 KV 是底座，引擎把 KV cache 切成固定大小的块，每个请求维护一张块表记录逻辑块到物理块的位置，碎片从「按序列」降到「按块」，最后一块最多浪费不到一个块的容量，块表还让同前缀多次采样与束搜索分支的共享变便宜，详见 [PagedAttention（分页 KV 缓存）](../concept/paged-attention.md)；连续批处理是调度层的对应物，调度单位是每一步而不是每个请求，某条请求生成完就退出并释放块，等待队列里的新请求在下一步补进来，收益与长度分布的方差正相关，详见 [连续批处理](../concept/continuous-batching.md)；前缀缓存建在前两者之上，对块内的 token 序列做哈希，命中的块复用已有 KV 并跳过这段 prefill，详见 [前缀缓存](../concept/prefix-caching.md)。显存紧张时还有抢占：丢掉某条请求的 KV 后重算，或换到主机内存，前者适合短序列，后者适合长序列[^vllm-engine]。
- **启动参数与行为边界**：资料给出的示例命令为 `vllm serve <model> --tensor-parallel-size 2 --max-model-len 32768 --max-num-seqs 256 --enable-prefix-caching`；显存占用比例是预算参数，引擎按它推算能放多少 KV 块，给满会把临时张量的余量吃掉；同时在跑的请求数上限与平均序列长度共同决定 KV 峰值，是最容易调过头的旋钮；单步 token 预算约束 prefill 与 decode 的混排比例；最大序列长度设得过大，峰值随之抬升。调参顺序是：先定长度上限，再定并发与预算，最后调块大小[^vllm-engine]。
- **代价与边界**：块表把 attention 的寻址变成间接访问，kernel 要按块 gather；块太小则元数据开销上升，块太大则尾部浪费增加，块大小需要按负载实测，没有普适最优值（原文未给出具体数值）[^vllm-engine]。前缀缓存的收益高度依赖前缀稳定性：系统提示里塞了时间戳或请求标识、检索片段顺序每次都不同，命中率会掉到很低，缓存白占显存还拖慢查表[^vllm-engine]。调度复杂度也真实存在：每步重组批次、prefill 与 decode 混跑会让每 token 输出时间抖动，抢占带来的重算放大尾延迟[^vllm-engine]。
- **与同类引擎的取舍**：TensorRT-LLM 走编译路线，把模型针对具体加速卡与精度离线编译成引擎并做大量算子融合，单卡性能上限通常最高，代价是编译耗时长、版本耦合紧、新架构跟进依赖官方；SGLang 的差异点在前缀复用与结构化程序，用基数树组织共享前缀，多轮对话与批量抽取这类负载更划算；TGI 起步早、部署形态简单，适合快速验证与中小规模服务，但分页管理与调度灵活度不如前两者。取舍可简化成三问：模型结构是否足够新、硬件是否只有一家供应商可选、前缀重合度是否高；三者都模糊时，vLLM 的覆盖面和生态让它成为默认起点[^vllm-engine]。归纳见 [推理服务引擎取舍](../concept/inference-serving-engine-tradeoffs.md)，落地流程见 [推理引擎选型流程](../procedure/serving-engine-selection.md)。
- **延伸阅读清单**：资料末尾列出 PagedAttention 论文、Orca、FlashAttention、SGLang 论文与 vLLM 项目文档五项[^vllm-engine]。

### 没讲什么

- 未给出块大小的默认值或推荐值、显存占用比例的具体百分比、单步 token 预算的具体数值[^vllm-engine]。
- 未给出各引擎之间的吞吐与延迟实测对比数据，也未给出任何软件版本号[^vllm-engine]。
- 未涉及具体模型结构的适配清单、量化方案细节与多机部署拓扑[^vllm-engine]。
- 未给出资料自身的版本、作者与生效日期[^vllm-engine]。

[^vllm-engine]: /raw/81-entity-vllm.md（《vLLM：开源推理引擎与 PagedAttention 的出处》）
