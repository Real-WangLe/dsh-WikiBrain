# MHA / MQA / GQA / MLA：注意力变体与 KV 成本

这四种变体解决的是同一个矛盾：推理时键值缓存（KV cache）既占显存又占带宽，而解码阶段又是典型的访存瓶颈。它们改变的是 key/value 头的数量与组织方式，本质是在「表达质量」与「每 token 的访存量」之间做权衡。选错变体，长上下文与高并发的成本曲线会完全不同。

## 标准多头注意力（MHA）的 KV 开销

MHA 有 n_h 个独立的头，每个头有自己的 Q/K/V 投影。生成第 t 个 token 时要读入全部历史 K/V，因此每层每 token 的缓存量约为 2 × n_h × d_head × 字节数。取 32 层、32 头、每头 128 维、FP16：单层单 token 约 16 KiB，整模型每 token 约 512 KiB；三万多 token 的上下文，单条请求的 KV cache 就到十几 GiB 量级。

更关键的是解码阶段的算术强度很低：每读一个权重或缓存元素只做很少的乘加，GPU 算力大量闲置，时间主要花在把 KV 从显存搬到片上。因此减少 KV 的读写量，往往比减少浮点运算数更能提升吞吐。

## MQA：全部 query 头共享一组 KV

多查询注意力（Multi-Query Attention, MQA）把 K/V 头数压到 1，所有 query 头共用同一组。KV cache 直接降到约 1/n_h，解码带宽瓶颈大幅缓解，解码吞吐可提升数倍。代价是表达能力下降：质量通常有可感知的损失，训练也更易不稳定，往往需要更保守的初始化和学习率。MQA 在追求极致解码速度、或显存极度受限的部署里仍有一席之地。

## GQA：分组共享的折中

分组查询注意力（Grouped-Query Attention, GQA）把 n_h 个 query 头分成 G 组，每组共享一组 KV，即 n_kv = G。G = n_h 时退化为 MHA，G = 1 时退化为 MQA，常见取值是 n_h 的四分之一到八分之一。

GQA 有一个很实用的性质：可以从已训练好的 MHA 检查点「继续训练」得到。把同组的 KV 头做平均池化作为初始化，再用少量 token 继续训练，成本远低于从头训练。这也是它能在开源模型里迅速普及的原因之一。

## MLA：低秩压缩 KV

多头潜在注意力（Multi-head Latent Attention, MLA）换了思路：不减少头的数量，而是把每层的 K/V 联合投影到一个低维潜在向量 c，缓存里只存这个低维潜向量与一小段携带位置信息的 key 分量，不存完整的 K/V，推理时再上投影还原。由于 c 的维度远小于 n_h × d_head，缓存可以压得很小，同时保留多头的表达空间。

难点在位置编码：旋转位置编码（Rotary Position Embedding, RoPE）会作用在 K 上，直接压缩会破坏位置信息。MLA 的做法是把 K 拆成两部分——一小段携带 RoPE 的分量，和一段不带位置信息的压缩分量，即所谓解耦 RoPE。另一个工程代价是上投影：推理时可以把上投影矩阵吸收进相邻线性层以避免显式展开，但这要求推理框架专门支持；不支持的实现里，额外的矩阵乘会抵消掉省下的带宽收益。

## 选型权衡

| 变体 | KV 头数 | 质量 | 解码吞吐 | 实现复杂度 |
| --- | --- | --- | --- | --- |
| MHA | n_h | 基准 | 低 | 最简单 |
| MQA | 1 | 通常下降 | 高 | 简单 |
| GQA | n_h/4 ~ n_h/8 | 接近 MHA | 较高 | 简单 |
| MLA | 潜在向量 | 接近或更好 | 高 | 复杂，需框架支持 |

经验判断：上下文长、并发高、以吞吐为目标时，GQA 是默认的安全选择；有专门 kernel 支持时 MLA 更省显存。模型小、头数少、延迟不敏感时，MHA 最省事。边缘部署可考虑 MQA，但要接受质量损失并做任务评测。

## 常见误区

一是以为「KV 头越少越好」。头太少会让不同语义子空间被迫共用同一组 KV，长文检索类任务最先退化，而且这种退化在短问答上往往看不出来。

二是忽略权重形状的对应关系。GQA 模型不能按 MHA 的方式加载，头数不匹配，权重形状也对不上；换推理框架时必须确认它读得懂配置里的 KV 头数。

三是把「KV cache 省了」直接等同于「上下文可以无限拉长」。省显存只是必要条件，位置外推能力、训练长度、有效检索能力是另外几件事。

四是不做端到端测量。论文里的带宽收益，常被 kernel 实现细节和实际 batch 形状吃掉，务必在自己的服务链路上压测。

## 延伸阅读

- Fast Transformer Decoding: One Write-Head is All You Need
- GQA: Training Generalized Multi-Query Transformer Models from Multi-Head Checkpoints
- DeepSeek-V2: A Strong, Economical, and Efficient Mixture-of-Experts Language Model
- Efficiently Scaling Transformer Inference
