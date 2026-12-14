---
type: Concept
title: 混合精度训练：主权重、loss scaling 与格式选择
description: 用低精度做前向反向、用 FP32 保存主权重与敏感累加，并配合 loss scaling；补充 FP16 上溢/下溢、BF16 范围限制及混合精度+Adam 每参数约 16 字节的状态占用，并附一次真实 loss spike 中精度链路的复盘证据。
tags:
  - 混合精度
  - BF16
  - FP8
  - loss-scaling
  - 预训练
  - 训练稳定性
  - 显存估算
  - 故障复盘
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:07:17+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:09:01+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:12:20+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T15:03:03+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:10+08:00
  - by: human:reviewer
    at: 2026-12-14T15:16:42+08:00
x-wiki-brain-content-hash: sha256:d1847f4fac4f9df5c2ea185d8e366744de37e282fcea64b052bd351e1461a0e4
sources:
  - id: pretrain-loss-spike-case
    resource: /raw/84-case-pretrain-loss-spike.md
    title: 84-case-pretrain-loss-spike.md
  - id: token-budget
    resource: /raw/18-pretrain-token-budget.md
    title: 18-pretrain-token-budget.md
  - id: pretrain-stability
    resource: /raw/16-pretrain-stability.md
    title: 16-pretrain-stability.md
  - id: mixed-precision
    resource: /raw/14-pretrain-mixed-precision.md
    title: 14-pretrain-mixed-precision.md
---

# 混合精度训练：主权重、loss scaling 与格式选择

## 现象

混合精度训练（mixed precision training）的典型形态是：矩阵乘用低精度格式，主权重与小量累加用高精度保存，从而在几乎不掉精度的前提下把算力与显存开销降下来；它已经是预训练的标准配置[^mixed-precision]。FP8 把这一思路再推一步，代价是对缩放策略和硬件支持的要求显著提高[^mixed-precision]。

三种格式的数值特性差异是理解后续一切现象的起点[^mixed-precision]：

- **FP16**：1 位符号、5 位指数、10 位尾数；尾数长、相对精度高（约千分之一），但指数范围窄，最大约 6.5 万，最小正规数在 6×10⁻⁵ 量级，容易上溢或下溢[^mixed-precision]。
- **BF16**：1 位符号、8 位指数、7 位尾数；指数范围与 FP32 相同（约 10³⁸），几乎不会溢出，代价是精度只有约 1/256[^mixed-precision]。
- **FP8**：常见两种变体，E4M3 尾数多、范围小（最大值约 448），E5M2 范围大、精度低；单看格式，FP8 的动态范围远不足以表示激活与梯度，必须靠缩放（scaling）把数值映射进可表示区间[^mixed-precision]。

精度出问题时的常见症状有：loss 在若干步后突然变成 NaN 或 inf；loss 曲线抖动幅度明显变大；梯度范数异常增大或长期为零（下溢）；验证集困惑度比 BF16 基线高出一截却查不出 bug[^mixed-precision]。

从训练稳定性的角度看，精度问题会以两种典型形态出现：一是 FP16 下 attention logits 或 softmax 上溢；二是缩放策略失配导致梯度下溢为零，模型「停止学习」后再突然被大梯度冲击。BF16 缓解了范围问题，但并没有解决分布漂移[^pretrain-stability]。

一次真实故障把上述症状串成了完整链条：loss 在几十步的窗口内从平稳下降突然抬升，随后在高位小幅震荡而不回落；同一窗口里裁剪前的梯度范数出现尖峰，放大到平时的数十倍；个别层的输出激活最大值持续走高，几层归一化后的统计量明显偏离基线；loss scale 也在剧烈抖动，连续多次下调之后仍未自行恢复[^pretrain-loss-spike-case]。抬升后不回落、且梯度与激活同时异常，属于必须人工干预的那一类[^pretrain-loss-spike-case]。

## 可能原因

**主权重与累加精度**。混合精度的关键约定是：前向反向用低精度，但优化器里维护一份 FP32 的主权重（master weights），参数更新在 FP32 上完成，再把结果转回低精度供下一步使用；梯度累加、归约（all-reduce）与 softmax、LayerNorm 这类对精度敏感的算子通常也走 FP32[^mixed-precision]。敏感算子若误用低精度，就是精度下降的常见来源[^mixed-precision]。

**FP16 必须配 loss scaling**。做法是把 loss 乘一个大的常数，使梯度整体上移、避开下溢，更新前再除回去；静态缩放需要人工试，动态缩放（检测到 inf/nan 就回退并减半，连续多步正常就翻倍）更常用[^mixed-precision]。BF16 因为范围足够，一般不需要 loss scaling，这也是它更省心的主要原因[^mixed-precision]。

**格式选择的取舍**。对训练而言「范围够用」比「精度更高」更重要，因此大模型预训练普遍首选 BF16[^mixed-precision]。早年不少大模型用 FP16 训练，需要小心调缩放参数，偶尔一步溢出就前功尽弃，只能从检查点回滚；换到 BF16 后这类问题大幅减少，代价是同等数值下有效尾数变少、理论上精度略低，但实测在常规预训练规模上差距很小[^mixed-precision]。现在更常见的选择是：预训练用 BF16，推理或特定 GEMM 用 FP8，中间态的累加与非 GEMM 算子保持 FP32[^mixed-precision]。

**FP8 的难点不在格式而在缩放粒度**。逐张量（per-tensor）缩放只需一个标量、实现简单，但张量内部数值分布很宽时，个别极大值会把整体缩放压小，导致大部分数值被量化到零；因此主流做法是细粒度缩放：按块（如 128×128 的分块）或按通道维护缩放因子，配合延迟缩放（用上一步的统计量估算当前步的 scale），避免每步同步统计带来的开销[^mixed-precision]。另一半是硬件与算子支持：FP8 的 GEMM 需要加速器原生支持（较新的数据中心 GPU 已提供），且要求矩阵维度对齐、走专用算子库；注意力、归一化、归约等非 GEMM 部分通常仍留在 BF16/FP32，工程上一般是逐模块灰度替换，而不是一键全局切换[^mixed-precision]。

**数值精度是 loss spike 的独立诱因**。在稳定性视角下，精度问题被列为与数据异常、学习率、架构与初始化并列的一类诱因：FP16 的上溢与缩放失配造成的下溢都属于这一类，而 BF16 只消除了范围问题，分布漂移仍会累积[^pretrain-stability]。对应的稳定化手段之一，就是把敏感算子留在 FP32[^pretrain-stability]。

**真实故障中的精度链路**。该次训练采用半精度计算、单精度保存主权重，并行上组合了张量并行、流水线并行与数据并行并切分优化器状态，前期一直平稳[^pretrain-loss-spike-case]。根因是两条独立因素叠加：数据管道新上线的一条过滤规则放宽了文档长度限制，一批格式异常的长文档进入训练集，在注意力里产生极端 logits，在预热结束后的峰值学习率下触发上溢；半精度的 loss scale 反复重试之后仍把一次失控的更新放了过去，导致部分层的参数被推离正常范围[^pretrain-loss-spike-case]。值得注意的是，动态缩放的重试机制掩盖了第一次溢出，使现象看起来像「突然」发生[^pretrain-loss-spike-case]。单看数据或单看学习率都不足以解释，必须两者同时具备才会爆发——也就是说，精度配置在这里是放大器而非唯一根因[^pretrain-loss-spike-case]。

**显存口径：混合精度 + Adam 的每参数字节数**。按混合精度 + Adam 的口径逐项拆，每参数的状态大致是：BF16 权重 2 字节、BF16 梯度 2 字节、FP32 主权重 4 字节、Adam 一阶与二阶矩各 4 字节，合计约 16 字节[^token-budget]。也就是说「保留 FP32 主权重」不是可选项，而是显存预算里的固定项：主权重与两个 Adam 矩一起构成每参数 12 字节的 FP32 部分，低精度只省下了权重与梯度那 4 字节[^token-budget]。按这个口径，70B 模型仅状态就接近 1.1 TB，必然要分片[^token-budget]。剩下的显存给激活值，它随 batch × 序列长度 × 层数 × 隐藏维度增长，是长序列训练的主要压力来源；激活重计算用时间换显存，通常能把激活占用降一个数量级[^token-budget]。

## 排查入口

原文给出的排查顺序是[^mixed-precision]：

1. 先确认是否有 inf/nan 检查与动态缩放；
2. 再看缩放因子的历史曲线（持续下跌说明有系统性溢出）；
3. 然后检查敏感算子（softmax、LayerNorm、loss 归约）是否误用了低精度；
4. 最后再怀疑格式本身——多数问题出在缩放与算子边界，而不是 BF16 不够准。

实践上还有一条经验：换精度时不要同时改学习率和 batch，否则无法归因；先用小规模短跑对比 loss 曲线前几千步的贴合度，再放大规模[^mixed-precision]。

真实故障里的排查顺序则是「越靠近数据越先看」：先取出问题窗口的样本逐条看，发现长度处于分位数极高端、格式异常的长文档（含编码错乱与超长无换行片段）；再核对学习率与预热，确认曲线本身没有跳变但正处峰值平台；第三步才查混合精度，由 loss scale 反复下调判断上溢确实发生过；第四步逐卡比对梯度范数，排除并行切分错位与集合通信不一致；最后统计最近若干批次的重复率，把问题收敛到少数长文档上[^pretrain-loss-spike-case]。这条顺序说明：精度指标异常时，先确认是不是上游数据把数值推到了格式边界之外[^pretrain-loss-spike-case]。

恢复的判据同样要跨精度与优化两侧：loss 曲线重新贴合对照实验走势、裁剪前梯度范数的中位数与高分位数回到基线带内、各层激活最大值不再单调爬升，三项同时满足才算恢复有效，只盯 loss 一项很容易误判[^pretrain-loss-spike-case]。

监控侧至少要持续记录这几条曲线：梯度范数（裁剪前的原始值，裁剪后的值会掩盖问题）、更新范数与参数范数之比、各层激活的最大绝对值、loss scale（FP16 训练时）以及注意力熵；把它们与 loss 画在同一时间轴上，spike 发生前通常能看到前兆，例如梯度范数在几十步内缓慢爬升[^pretrain-stability]。

显存侧的核对顺序不同：先按约 16 字节/参数把状态占用算出来，再给激活留出与状态同量级甚至更多的余量，最后才谈利用率；口径本身也容易出错，显存写 GB 还是 GiB 就差百分之七，参数量算不算嵌入层与词表投影在小模型上差别可达一成[^token-budget]。

相关页面：

- 原始资料摘要：[混合精度与低精度训练：BF16、FP8 与稳定性](../source/mixed-precision-low-precision-training.md)
- FP8 的格式与工程实现：[FP8 训练](../concept/fp8-training.md)
- 逐项核对用：[低精度迁移检查清单](../procedure/low-precision-migration-checklist.md)
- 精度诱因的上层现象：[loss spike 与训练稳定性](../concept/loss-spike-and-training-stability.md)
- 配套的稳定化手段：[梯度裁剪](../concept/gradient-clipping.md)
- 每参数字节数怎么进预算：[训练成本估算](../concept/training-cost-estimation.md)
- 状态占用超预算时的分片方案：[ZeRO 与 FSDP](../concept/zero-fsdp.md)
- 精度链路被放大的完整复盘：[预训练 loss spike 的排查与恢复](../case/pretrain-loss-spike-recovery.md)
- 该复盘的原始资料摘要：[一次预训练 loss spike 的排查与恢复复盘](../source/pretrain-loss-spike-case.md)
- 回滚与恢复的处置流程：[训练稳定性回滚流程](../procedure/training-stability-rollback.md)

[^mixed-precision]: 14-pretrain-mixed-precision.md《混合精度与低精度训练：BF16、FP8 与稳定性》，「三种格式的数值特性」「主权重、梯度缩放与累加精度」「FP8 训练的关键」「从 FP16 迁移到 BF16 的实际差别」「精度下降的典型症状与排查」各节。
[^pretrain-stability]: 16-pretrain-stability.md《训练稳定性：loss spike、梯度裁剪与重启》，「loss spike 的常见诱因」「稳定化手段」「监控指标」各节。
[^token-budget]: 18-pretrain-token-budget.md《token 预算与训练成本估算》，「显存：每参数多少字节」「口径与换算」各节。
[^pretrain-loss-spike-case]: 84-case-pretrain-loss-spike.md《一次预训练 loss spike 的排查与恢复复盘》，「背景」「症状与时间线」「排查顺序」「根因」「处置与验证」各节。
