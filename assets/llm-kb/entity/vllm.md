---
type: Entity
title: vLLM 推理引擎
description: 面向大模型推理与服务的开源引擎，以分页 KV 管理为底座，配合连续批处理与前缀缓存提升服务吞吐，并提供 OpenAI 兼容接口、张量并行、量化与多模态输入支持。
tags:
  - 推理引擎
  - vLLM
  - PagedAttention
  - 显存管理
  - 服务吞吐
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T14:51:47+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T15:16:53+08:00
x-wiki-brain-content-hash: sha256:3644877f94f9b25c40af4c841b1ef6ed0b47d0edb6e718f35c1e7c062dfdaf4c
sources:
  - id: vllm-engine
    resource: /raw/81-entity-vllm.md
    title: 81-entity-vllm.md
---

# vLLM 推理引擎

vLLM 是一个面向大模型推理与服务的开源引擎，2023 年由加州大学伯克利分校的研究团队提出，最初目的是验证 PagedAttention 这套显存管理方案能否把服务吞吐拉起来，随后演化为社区共建的通用框架；它提供 OpenAI 兼容接口，同一套代码可加载数十种模型结构，支持张量并行、量化与多模态输入，是自建推理服务时被引用最多的基线之一[^vllm-engine]。

# 作用

- **设计取向**：把显存利用率当作一等公民。多数引擎早期版本把显存当黑箱，能跑起来就算过关；vLLM 反过来，先解决 KV cache 怎么放，再谈算子怎么快，因此设计围绕「块」展开：块表、回收、共享、前缀复用[^vllm-engine]。
- **解决显存碎片**：早期实现按请求的最大可能长度一次性预留连续显存，而输出长度事先不可知——留多了浪费，留少了要搬迁；实测里真正用于存放 KV 的显存常常不到分配量的一半，而 KV 恰好是并发上限的决定因素，浪费一半等于并发砍半[^vllm-engine]。
- **解决吞吐**：静态批处理要求一批请求同进同出，实际被最慢的那条拖住；一个短问答和一段长生成放在一起，短请求结束后那部分算力就空转，而解码阶段本就受显存带宽限制[^vllm-engine]。
- **核心机制**：分页 KV 是底座，把 KV cache 切成固定大小的块，每个请求维护一张块表记录逻辑块到物理块的位置，写满一块再申请下一块，碎片从「按序列」降到「按块」，最后一块最多浪费不到一个块的容量，详见 [分页 KV 管理（PagedAttention）](../concept/paged-attention.md)[^vllm-engine]。
- **调度层**：调度单位是每一步而不是每个请求，某条请求生成完就退出并释放块，等待队列里的新请求在下一步补进来，收益与长度分布的方差正相关，长短混杂的真实流量下吞吐提升往往是数倍，详见 [连续批处理](../concept/continuous-batching.md)[^vllm-engine]。
- **前缀复用**：对块内的 token 序列做哈希，命中的块复用已有 KV、跳过这段 prefill，多轮对话与固定系统提示这类负载天然受益，详见 [前缀缓存](../concept/prefix-caching.md)[^vllm-engine]。
- **接入形态**：接入侧通常走兼容协议，让上层沿用既有 SDK 与网关；多卡用张量并行，跨机用流水线并行[^vllm-engine]。

# 保护与封锁

这里的「保护」指引擎对显存与并发的自我约束机制，参数决定行为边界：

- **显存占用比例**是预算参数，引擎按它推算能放多少 KV 块；给满会把临时张量的余量吃掉[^vllm-engine]。
- **同时在跑的请求数上限**与平均序列长度共同决定 KV 峰值，是最容易调过头的旋钮[^vllm-engine]。
- **单步 token 预算**约束 prefill 与 decode 的混排比例；**最大序列长度**设得过大，峰值随之抬升[^vllm-engine]。
- **显存紧张时的抢占**：丢掉某条请求的 KV 后重算，或换到主机内存；前者适合短序列，后者适合长序列[^vllm-engine]。
- **块级共享**：块表让共享变便宜——同一前缀的多次采样、束搜索的分支可以指向同一批物理块，写入时再做复制[^vllm-engine]。

最常见的启动方式是一条命令拉起兼容服务[^vllm-engine]：


vllm serve <model> --tensor-parallel-size 2 --max-model-len 32768 \
  --max-num-seqs 256 --enable-prefix-caching


调参顺序建议：先定长度上限，再定并发与预算，最后调块大小[^vllm-engine]。

# 常见关联故障

- **块大小两难**：分页不是免费的，块表把 attention 的寻址变成间接访问，kernel 要按块 gather；块太小则元数据开销上升，块太大则尾部浪费增加，块大小需要按负载实测，没有普适最优值[^vllm-engine]。
- **前缀缓存命中率低**：收益高度依赖前缀稳定性。系统提示里塞了时间戳或请求标识、检索片段顺序又每次都不同，命中率会掉到很低，缓存白占显存还拖慢查表[^vllm-engine]。
- **尾延迟抖动**：调度复杂度真实存在——每步重组批次、prefill 与 decode 混跑，会让每 token 输出时间抖动；抢占带来的重算放大尾延迟[^vllm-engine]。
- **选型困惑**：TensorRT-LLM 走编译路线，单卡性能上限通常最高，代价是编译耗时长、版本耦合紧、新架构跟进依赖官方；SGLang 用基数树组织共享前缀，多轮对话与批量抽取更划算；TGI 起步早、部署形态简单，适合快速验证与中小规模服务，但分页管理与调度灵活度不如前两者。取舍可简化成三问：模型结构是否足够新、硬件是否只有一家供应商可选、前缀重合度是否高；三者都模糊时 vLLM 的覆盖面和生态让它成为默认起点[^vllm-engine]。详见 [推理服务引擎取舍](../concept/inference-serving-engine-tradeoffs.md) 与 [服务引擎选型流程](../procedure/serving-engine-selection.md)。

[^vllm-engine]: 81-entity-vllm.md（vLLM：开源推理引擎与 PagedAttention 的出处）
