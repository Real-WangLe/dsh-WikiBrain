---
type: Concept
title: MoE 负载均衡：容量因子、token 丢弃与辅助损失
description: 训练时用容量因子固定专家张量形状，超出容量的 token 被丢弃；用负载均衡损失、路由器 z-loss 与路由策略调整防止赢者通吃；补充推理批内路由倾斜、容量因子/专家复制/动态路由/请求级调度四类缓解与丢弃率监控。
tags:
  - MoE
  - 负载均衡
  - 路由
  - 训练稳定性
  - 稀疏激活
  - 推理服务
  - 尾延迟
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:47:47+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:04:46+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:12+08:00
  - by: human:reviewer
    at: 2026-12-14T13:57:12+08:00
x-wiki-brain-content-hash: sha256:6a6608a38a4f940c855fa7316e06974afca12bb03bf89690b84b3647a357bd4c
sources:
  - id: moe-inference-serving
    resource: /raw/36-infer-moe-serving.md
    title: 36-infer-moe-serving.md
  - id: moe-sparse-activation
    resource: /raw/03-arch-moe.md
    title: 03-arch-moe.md
---

# MoE 负载均衡：容量因子、token 丢弃与辅助损失

## 现象

- **赢者通吃**：如果路由器把大部分 token 都发给少数几个专家，热门专家就会过载丢 token，冷门专家几乎不更新，训练效率崩掉[^moe-sparse-activation]。
- **token 丢弃（token dropping）**：训练时每个专家能处理的 token 数由容量因子决定，容量 ≈ 容量因子 × 总 token 数 / 专家数；超出容量的 token 会被丢弃，直接走残差绕过该层[^moe-sparse-activation]。推理侧容量因子是「每个专家最多处理 容量因子 × 平均 token 数」的上限；一旦触发丢弃，被丢的 token 少算了一部分专家，输出质量下降，长尾输入受影响最大[^moe-inference-serving]。
- **长尾延迟**：一个 batch 里只要有一个专家过载，整批就要等它；负载不均直接表现为长尾延迟，而平均值看起来正常[^moe-sparse-activation]。
- **批内路由倾斜与「均值骗人」**：训练时的辅助均衡损失只保证长期平均均衡，单个 batch 内仍可能严重倾斜——一批请求里突然来了大量代码或中文，对应专家被打爆，其余专家闲置；MoE 层的完成时间由最热的专家决定，于是平均利用率看起来不错，P99 却很难看[^moe-inference-serving]。
- **木桶效应**：一张卡上有热专家，整层的 all-to-all 都要等它，即使别的卡很闲[^moe-inference-serving]。
- **专家失去专业化**：辅助损失权重太大时，路由会被强行摊平，专家失去专业化，模型退化成「多个小 FFN 的平均」[^moe-sparse-activation]。

## 可能原因

- **容量因子设定**：容量因子主要是为了固定张量形状、便于批量计算，本身并不保证负载均匀；原文未给出容量因子的具体取值[^moe-sparse-activation]。
- **路由分数漂移与数值膨胀**：路由分数的整体漂移会让少数专家持续占优，需要专门的正则项抑制[^moe-sparse-activation]。
- **路由是离散选择**：梯度只能通过被选中专家的门控权重回传；加上辅助损失、容量截断和混合精度，MoE 对超参比稠密模型敏感得多，多数实现会用 FP32 计算路由分数[^moe-sparse-activation]。
- **专家粒度设计**：专家越多、每个越小，组合空间越大，但路由也越难学好[^moe-sparse-activation]。
- **训练与推理的机制差异**：训练时丢弃是常规操作，为的是固定形状；推理时主流引擎按实际路由计算，通常不设固定容量，但容量因子在推理侧仍是可配置的上限，一旦启用，丢弃就会带来质量风险[^moe-sparse-activation][^moe-inference-serving]。
- **训练分布与推理分布不一致**：只看训练时的均衡损失不够，推理的批内分布与训练分布并不一致[^moe-inference-serving]。
- **领域混合突变**：一批请求里突然集中出现大量代码或中文，对应专家被打爆，其余专家闲置，单 batch 内路由严重倾斜[^moe-inference-serving]。
- **木桶效应**：一张卡上有热专家，整层的 all-to-all 都要等它，即使别的卡很闲，尾延迟因此被最慢的专家拖住[^moe-inference-serving]。

## 排查入口

1. **负载均衡损失**：把「各专家实际收到 token 的比例」与「路由器给出的平均概率」做点积，作为辅助损失加入总目标，鼓励两者都接近均匀[^moe-sparse-activation]。
2. **路由器 z-loss**：惩罚 `log(Σexp(logits))²`，抑制路由分数的整体漂移与数值膨胀[^moe-sparse-activation]。
3. **容量与路由策略调整**：提高容量因子、改用专家选择路由（让专家选 token 而不是 token 选专家），或加入随机抖动[^moe-sparse-activation]。
4. **控制辅助损失权重**：权重过大会摊平路由、削弱专家专业化，需要与均衡效果一起权衡[^moe-sparse-activation]。
5. **推理侧四类缓解**：容量因子（限制每个专家最多处理多少 token，溢出部分丢弃或走替代路径）、专家复制（把热专家在多个设备上放副本，路由时二次分流）、动态路由（按队列长度把 token 改派到次优专家）、请求级调度（把领域相近的请求错开，避免同一批全压在同一组专家上）[^moe-inference-serving]。
6. **丢弃策略与丢弃率监控**：在线服务建议优先不丢弃——用动态容量、溢出到次优专家、或允许专家队列变长（接受尾延迟上升）；离线批处理可以用丢弃换吞吐与显存稳定；无论哪种策略都要监控丢弃率，它是最直接的质量风险指标，也是唯一能在线上看到的路由异常信号[^moe-inference-serving]。
7. **压测与批上限**：压测必须用真实领域混合的流量，纯英文通用语料会把路由不均的问题完全掩盖；批上限按 P99 而不是均值来定[^moe-inference-serving]。
8. **回到结构本身**：MoE 层由 N 个专家加一个路由器（gate，小线性层）组成，常见设置是 k = 1 或 2；若 N = 64、k = 2，每个 token 的非嵌入计算量大约只有同总参数量稠密模型的几十分之一，省的是每 token 的计算量与权重读取量，不是静态的权重占用[^moe-sparse-activation]。

相关页面：[混合专家（MoE）](../concept/mixture-of-experts.md)、[MoE 专家并行](../concept/moe-expert-parallelism.md)、[MoE 采用检查清单](../procedure/moe-adoption-checklist.md)、[36-infer-moe-serving.md](../source/moe-inference-serving.md)。

[^moe-sparse-activation]: 03-arch-moe.md，《混合专家（MoE）：稀疏激活、路由与负载均衡》——「容量因子、token 丢弃与负载均衡」「为什么稀疏激活能省计算」「工程难点」各节。
[^moe-inference-serving]: 36-infer-moe-serving.md，《MoE 推理：专家并行、all-to-all 与尾延迟》——「批内路由不均与尾延迟」「容量因子与丢弃」「实践建议」「常见误区」各节。
