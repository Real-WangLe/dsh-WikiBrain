---
type: Source
title: 位置编码：从正弦编码到 RoPE / YaRN（资料摘要）
description: 一份讲位置编码的资料：绝对编码与相对偏置的局限、RoPE 的旋转矩阵直觉与频率设计、PI/NTK-aware/YaRN 三类长上下文扩展手段、与 KV cache 的关系及四个常见坑。
tags:
  - 位置编码
  - RoPE
  - 长上下文
  - 注意力机制
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:51:51+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T10:58:29+08:00
x-wiki-brain-content-hash: sha256:38038d2b548a7a9df6fdadaac292abf010d0a7be997b66d00b3f10b5b933d84a
sources:
  - id: arch-position-encoding
    resource: /raw/05-arch-position-encoding.md
    title: 05-arch-position-encoding.md
---

# 位置编码：从正弦编码到 RoPE / YaRN（资料摘要）

# 资料信息

本页是对原始资料 `05-arch-position-encoding.md` 的摘要，原文未给出作者、版本号与生效日期[^arch-position-encoding]。

资料的主题是位置编码：为什么注意力需要位置信息、绝对位置编码与相对位置偏置各自的局限、旋转位置编码（RoPE）的推导直觉与频率设计，以及把上下文窗口拉长时常用的三类扩展手段[^arch-position-encoding]。

原文的出发点是：[自注意力](../concept/self-attention.md) 本身对顺序不敏感，打乱输入序列后每个位置的输出只跟着自己的 query 走，模型无法区分「猫追狗」和「狗追猫」；位置编码就是把顺序信息注入注意力计算的小部件，却直接决定模型能处理多长的上下文与外推能力[^arch-position-encoding]。

# 覆盖范围

## 讲了什么

- **绝对位置编码**：原始 Transformer 用不同频率的正弦/余弦生成位置向量并加到 token 表示上，不依赖序列长度；另一种是把位置当作可学习参数，实现简单但超出训练长度就没有定义。共同问题是只给「我在第几个位置」的绝对信息，而语言里真正重要的是相对关系[^arch-position-encoding]。
- **相对位置与 RoPE**：相对位置编码直接把「i 与 j 的距离」写进注意力分数（如 T5 的相对偏置、ALiBi 的线性衰减），实现简单、外推性较好但表达形式受限；RoPE 则把每对维度看作二维平面上的向量，按位置乘旋转矩阵，使内积只依赖夹角差 (m−n)θ，位置信息以「相对相位」进入注意力分数，不增加参数量[^arch-position-encoding]。
- **频率设计**：RoPE 的频率基底 base 常见取 10000，决定「多远算远」；超出训练长度的位置会落到没见过的相位区间，注意力分数失真，长文表现断崖式下降[^arch-position-encoding]。
- **三类长上下文扩展手段**（详见 [长上下文扩展](../concept/long-context-extension.md)）：位置插值（PI）把超长位置按比例压缩回训练范围、等价于降低旋转速度，需要少量继续训练；NTK-aware 缩放按频率分层调整，高频维度基本不缩、低频维度按比例内插压缩；YaRN 在 NTK 思路上分段处理不同频率，并对注意力 logits 做温度修正以补偿注意力分布变平，通常配合少量长文数据继续训练[^arch-position-encoding]。
- **与注意力分数的关系**：位置编码只影响 q·k 这一步，不影响 value 的聚合方式，因此与 [KV cache](../concept/kv-cache.md) 正交；缓存里存的是已经乘过旋转的 k，位置信息已烧进数值，所以同一个 token 在不同位置必须重新计算 k——前缀位置固定时缓存可复用，一旦插入或移动位置缓存就失效[^arch-position-encoding]。
- **四个常见坑**：把「外推不崩」当成「有效长上下文」（须用 needle-in-a-haystack 类检索任务评估，不能只看困惑度）；忽略训练长度与推理长度的匹配（8K 训练硬拉到 128K 通常远不如长文继续训练过的模型）；忘记位置编码与分词、对话模板的耦合（换框架没读到 RoPE 缩放参数会表现为「模型突然变笨」）；以为位置编码可以随便换（换 base 或缩放方式都需继续训练适配）[^arch-position-encoding]。
- **实践建议**：先明确目标上下文长度与训练预算；只是小幅延长（如 8K 到 32K）时 PI 或 NTK 缩放加少量继续训练成本最低；要稳定支持很长上下文则需在预训练阶段就采用较长序列并在后训练加入长文数据，评估一律以任务指标为准[^arch-position-encoding]。

## 没讲什么

- 原文未给出任何具体实验数据、困惑度数值或检索任务的通过率，只给出定性结论[^arch-position-encoding]。
- 原文未给出 RoPE 各维度频率的具体取值表、NTK-aware 与 YaRN 的完整公式与超参数，也未给出「少量继续训练」的步数或数据量[^arch-position-encoding]。
- 原文未讨论位置编码与具体推理框架配置项的对应关系，只提示缩放参数写在配置里、换框架时容易没读到[^arch-position-encoding]。
- 原文未涉及多模态位置编码、二维/三维位置编码等变体[^arch-position-encoding]。

## 相关页面

- 概念：[位置编码](../concept/position-encoding.md)
- 概念：[长上下文扩展](../concept/long-context-extension.md)
- 概念：[KV cache](../concept/kv-cache.md)
- 概念：[自注意力](../concept/self-attention.md)
- 流程：[长上下文扩展检查清单](../procedure/long-context-extension-checklist.md)

[^arch-position-encoding]: 05-arch-position-encoding.md（原始资料全文，未标注章节号与页码）
