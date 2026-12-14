---
type: Source
title: 混合专家（MoE）：稀疏激活、路由与负载均衡（资料摘要）
description: 一份讲 MoE 如何用多个专家 FFN 与 top-k 路由实现稀疏激活，并覆盖容量因子、负载均衡、专家并行与选型建议的资料。
tags:
  - MoE
  - 稀疏激活
  - 路由
  - 负载均衡
  - 专家并行
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:47:47+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:29+08:00
x-wiki-brain-content-hash: sha256:163a0cc5dc9702cf9c5f468f22648be9fca2645e52fff734cadf79e35cdc4c14
sources:
  - id: moe-sparse-activation
    resource: /raw/03-arch-moe.md
    title: 03-arch-moe.md
---

# 混合专家（MoE）：稀疏激活、路由与负载均衡（资料摘要）

# 资料信息

- 原始文件：`/raw/03-arch-moe.md`，标题《混合专家（MoE）：稀疏激活、路由与负载均衡》[^moe-sparse-activation]
- 版本号、作者、生效日期：原文未给出[^moe-sparse-activation]
- 资料性质：架构原理说明 + 工程实践建议，非厂商操作规范[^moe-sparse-activation]

# 覆盖范围

**讲了什么**

- MoE 层的基本结构：把 Transformer 前馈层的一个大 FFN 换成 N 个并行专家小 FFN，再由路由器（router / gate，一个小线性层）为每个 token 选出 top-k 个专家，按归一化门控权重加权求和；常见设置是 k = 1 或 2，也有模型额外配置对所有 token 都激活的「共享专家」[^moe-sparse-activation]。专家粒度是设计变量：专家越多、每个越小，组合空间越大，但路由越难学好[^moe-sparse-activation]。原理层面的展开见 [混合专家（MoE）](../concept/mixture-of-experts.md)。
- 容量因子与 token 丢弃：训练时每个专家可处理的 token 数约为「容量因子 × 总 token 数 / 专家数」，超出容量的 token 被丢弃并直接走残差绕过该层；容量因子主要用于固定张量形状、便于批量计算，而主流推理引擎在解码时按实际路由计算，一般不设固定容量、也不丢 token[^moe-sparse-activation]。
- 负载均衡：路由器把大部分 token 发给少数专家会造成「赢者通吃」——热门专家过载丢 token、冷门专家几乎不更新；对策包括负载均衡损失（各专家实际收到 token 的比例与路由器平均概率做点积作为辅助损失）、路由器 z-loss（惩罚 `log(Σexp(logits))²`）、以及提高容量因子 / 改用专家选择路由 / 加入随机抖动等容量与路由策略调整[^moe-sparse-activation]。辅助损失权重过大会把路由强行摊平，使专家失去专业化[^moe-sparse-activation]。详见 [MoE 负载均衡](../concept/moe-load-balancing.md)。
- 稀疏激活为什么省计算：稠密模型每个 token 都要过全部参数，MoE 每个 token 只过 k 个专家；原文举例 N = 64、k = 2 时，每个 token 的非嵌入计算量大约只有同总参数量稠密模型的几十分之一，于是可在同样算力预算下把总参数放大一到两个数量级[^moe-sparse-activation]。省的是每 token 的计算量与权重读取量，不是静态权重占用——显存始终要看总参数[^moe-sparse-activation]。
- 工程难点：专家并行带来的 all-to-all 通信（通信量与「每 token 选中的专家数 × hidden 维度」成正比，跨节点时成为瓶颈）、单个专家过载导致的长尾延迟、路由离散选择带来的训练不稳定（多数实现用 FP32 计算路由分数）、以及专家常驻显存与 checkpoint 体积按总参数量计算[^moe-sparse-activation]。通信侧展开见 [MoE 专家并行](../concept/moe-expert-parallelism.md)。
- 实践建议：判断 MoE 是否适合先看三件事——并发是否足够大（batch 小时专家利用率低、稀疏化收益打折）、显存能否装下总参数（装不下要走专家卸载，延迟不可控）、推理框架是否支持专家并行与 all-to-all；自建训练时先用小规模实验确认路由不会塌缩再放大规模[^moe-sparse-activation]。可对照 [MoE 选型检查清单](../procedure/moe-adoption-checklist.md) 逐项核对。
- 常见误区：把「总参数」当成「激活参数」来估算算力和显存（算力看激活参数，显存看总参数）；以及认为 MoE 一定比稠密模型便宜——它省计算但更吃显存和通信[^moe-sparse-activation]。

**没讲什么**

- 没有给出任何具体模型的参数量、专家数、容量因子取值或性能基准数字，除 N = 64、k = 2 这一举例与 k = 1 或 2 的常见设置外，其余数值原文未给出[^moe-sparse-activation]。
- 没有给出 all-to-all 通信量、尾延迟、显存占用的具体量化指标或测量方法[^moe-sparse-activation]。
- 没有给出可执行的部署步骤、配置项名称或厂商工具链细节，只到「先看三件事」的判断层面[^moe-sparse-activation]。
- 延伸阅读仅列出文献标题（Sparsely-Gated MoE、Switch Transformers、GShard、DeepSeekMoE、Mixtral of Experts），未给出出处链接与年份[^moe-sparse-activation]。

[^moe-sparse-activation]: 03-arch-moe.md《混合专家（MoE）：稀疏激活、路由与负载均衡》全文
