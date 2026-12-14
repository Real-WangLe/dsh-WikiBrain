# 混合专家（MoE）：稀疏激活、路由与负载均衡

混合专家（Mixture of Experts, MoE）把 Transformer 前馈层里的一个大 FFN 换成多个并行的「专家」小 FFN，再由一个路由器为每个 token 选择其中少数几个。这样模型的总参数量可以做得很大，但每个 token 实际参与计算的参数只有一小部分。它是当前在不线性增加推理计算的前提下扩张模型容量的主要手段。

## MoE 层的结构

一个 MoE 层包含 N 个专家（每个就是一个独立的前馈网络）和一个路由器（router，也叫 gate）。路由器是一个小线性层，输出 N 个分数：

```
logits = x · W_g
p = softmax(logits)
选中 top-k 个专家：idx = topk(p, k)
y = Σ_{i∈idx} (p_i / Σ p) · Expert_i(x)
```

常见设置是 k = 1 或 2。也有的模型额外配置若干个「共享专家」，对所有 token 都激活，用来承载通用知识、减少专家之间的冗余。专家的粒度是设计变量：专家越多、每个越小，组合空间越大，但路由也越难学好。

## 容量因子、token 丢弃与负载均衡

训练时，每个专家能处理的 token 数由容量因子（capacity factor）决定：容量 ≈ 容量因子 × 总 token 数 / 专家数。超出容量的 token 会被丢弃（token dropping），直接走残差绕过该层。容量因子主要是为了固定张量形状、便于批量计算；主流推理引擎在解码时按实际路由计算，一般不设固定容量、也不丢 token（详见《MoE 推理：专家并行、all-to-all 与尾延迟》一篇）。

如果路由器把大部分 token 都发给少数几个专家，就会出现「赢者通吃」：热门专家过载丢 token，冷门专家几乎不更新，训练效率崩掉。常用对策有三类：

- 负载均衡损失：把「各专家实际收到 token 的比例」与「路由器给出的平均概率」做点积，作为辅助损失加入总目标，鼓励两者都接近均匀。
- 路由器 z-loss：惩罚 `log(Σexp(logits))²`，抑制路由分数的整体漂移与数值膨胀。
- 容量与路由策略调整：提高容量因子、改用专家选择路由（让专家选 token 而不是 token 选专家），或加入随机抖动。

这些辅助损失有副作用：权重太大时，路由会被强行摊平，专家失去专业化，模型退化成「多个小 FFN 的平均」。

## 为什么稀疏激活能省计算

稠密模型每个 token 都要过全部参数；MoE 每个 token 只过 k 个专家。若 N = 64、k = 2，每个 token 的非嵌入计算量大约只有同总参数量稠密模型的几十分之一。于是可以在同样的算力预算下把总参数放大一到两个数量级，用容量换质量。这是「大参数量、小计算量」的确切含义：省的是每 token 的计算量与权重读取量，不是静态的权重占用——显存始终要看总参数。

## 工程难点

- 专家并行（expert parallelism）：不同专家放在不同设备上，token 需要通过网络发送到对应设备再取回，形成 all-to-all 通信。通信量与「每 token 选中的专家数 × hidden 维度」成正比，跨节点时会成为瓶颈。
- 尾延迟：一个 batch 里只要有一个专家过载，整批就要等它。负载不均直接表现为长尾延迟，而平均值看起来正常。
- 训练不稳定：路由是离散选择，梯度只能通过被选中专家的门控权重回传；加上辅助损失、容量截断和混合精度，MoE 对超参比稠密模型敏感得多。多数实现会用 FP32 计算路由分数。
- 显存与检查点：所有专家都必须常驻显存或可快速换入，checkpoint 体积按总参数量算，微调与量化工具链对 MoE 的支持常落后于稠密模型。

## 实践建议

判断一个 MoE 模型是否适合，先看三件事：你的并发是否足够大（batch 小的时候专家利用率低，稀疏化的收益打折）；你的显存能否装下总参数（装不下就得走专家卸载，延迟不可控）；你的推理框架是否支持专家并行与 all-to-all。自建训练时，先用小规模实验确认路由不会塌缩，再放大规模。

## 常见误区

把「总参数」当成「激活参数」来估算算力和显存，是最常见的错误：算力看激活参数，显存看总参数。另一个误区是认为 MoE 一定比稠密模型便宜——它省计算但更吃显存和通信，详见《稠密模型 vs 稀疏专家模型》一篇。

## 延伸阅读

- Outrageously Large Neural Networks: The Sparsely-Gated Mixture-of-Experts Layer
- Switch Transformers: Scaling to Trillion Parameter Models with Simple and Efficient Sparsity
- GShard: Scaling Giant Models with Conditional Computation and Automatic Sharding
- DeepSeekMoE: Towards Ultimate Expert Specialization in Mixture-of-Experts Language Models
- Mixtral of Experts
