---
type: Concept
title: loss spike 与训练稳定性
description: 预训练 loss spike 的四类诱因、稳定化手段、回滚与数据跳过策略及监控指标的组合。
tags:
  - 预训练
  - 训练稳定性
  - loss-spike
  - 梯度裁剪
  - 混合精度
  - 数据质量
  - 故障复盘
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:09:01+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T15:03:03+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:09+08:00
  - by: human:reviewer
    at: 2026-12-14T15:16:36+08:00
x-wiki-brain-content-hash: sha256:2e3f12cac811eaae075aecb8141598db62cb2961613963bedd1df152e93c07bc
sources:
  - id: pretrain-loss-spike-case
    resource: /raw/84-case-pretrain-loss-spike.md
    title: 84-case-pretrain-loss-spike.md
  - id: pretrain-stability
    resource: /raw/16-pretrain-stability.md
    title: 16-pretrain-stability.md
---

# loss spike 与训练稳定性

大模型预训练动辄数周、耗资巨大，一次不可恢复的 loss 爆炸就可能让整段计算作废。训练稳定性研究的核心问题是「如何让曲线平滑下降、出事时如何快速恢复」，它没有银弹，本质是一套监控、预防与回滚的组合拳[^pretrain-stability]。

# 现象

- loss 曲线在某个 step 突然抬升，即所谓 loss spike；轻微抖动后能自行恢复的通常不必干预，一旦 loss 抬升后不回落、或梯度范数持续异常放大，就必须回滚[^pretrain-stability]。
- spike 发生前往往有前兆：把梯度范数、更新范数与参数范数之比、各层激活最大绝对值、loss scale、注意力熵与 loss 画在同一时间轴上，可以看到梯度范数在几十步内缓慢爬升[^pretrain-stability]。
- 数值精度问题表现为两种相反形态：FP16 下 attention logits 或 softmax 上溢；缩放策略失配导致梯度下溢为零，模型「停止学习」后再突然被大梯度冲击[^pretrain-stability]。
- 一次中等规模预训练（数十亿到百亿参数区间）的故障记录给出了典型形态：loss 在几十步的窗口内从平稳下降突然抬升，随后在高位小幅震荡而不回落；同一窗口里裁剪前的梯度范数出现尖峰，放大到平时的数十倍；个别层的输出激活最大值持续走高，几层归一化后的统计量明显偏离基线；loss scale 剧烈抖动，连续多次下调之后仍未自行恢复[^pretrain-loss-spike-case]。
- 该案例的判断依据是「抬升后不回落」加「梯度与激活同时异常」，属于必须人工干预的那一类，而不是可以继续观察的抖动[^pretrain-loss-spike-case]。完整时间线见 [预训练 loss spike 排查与恢复复盘](../case/pretrain-loss-spike-recovery.md)，原始记录见 [84-case-pretrain-loss-spike.md](../source/pretrain-loss-spike-case.md)。

# 可能原因

原文把诱因归为四类[^pretrain-stability]：

1. **数据异常**：某个 batch 里出现超长重复串、乱码、编码错乱或格式极端的样本（如整段无空白的符号），这些样本会在注意力里产生极大 logits，进而引发梯度爆炸。相关机制见 [自注意力](../concept/self-attention.md)。
2. **学习率**：峰值学习率偏高、warmup 太短会让早期参数更新过猛；衰减阶段学习率突然变化也可能诱发。参见 [学习率调度](../concept/learning-rate-schedule.md)。
3. **数值精度**：FP16 的范围问题与缩放策略失配；BF16 缓解了范围问题，但没解决分布漂移。参见 [混合精度训练](../concept/mixed-precision-training.md)。
4. **架构与初始化**：残差分支输出范数随深度累积、LayerNorm 参数漂移、注意力 logits 无界增长。这些是慢性问题，会在某一步集中爆发。参见 [残差流归一化](../concept/residual-stream-normalization.md)。

实际故障中诱因常常是叠加而非单一：上述案例的根因是两条独立因素同时具备——数据管道新上线的一条过滤规则放宽了对文档长度的限制，使一批格式异常的长文档进入训练集，这些文档在注意力里产生极端 logits；而事发时学习率正处在预热结束后不久的高位平台段，任何一次异常更新都会被放大，半精度的 loss scale 反复重试之后仍把一次失控的更新放了过去，导致部分层参数被推离正常范围[^pretrain-loss-spike-case]。单看数据或单看学习率都不足以解释这次爆发[^pretrain-loss-spike-case]。数据侧的具体坑见 [数据管道陷阱](../concept/data-pipeline-pitfalls.md)。

# 稳定化手段

- **梯度裁剪**：最基础的一道，按全局范数裁到固定阈值（常用 1.0），把单个坏 batch 的影响限制住。详见 [梯度裁剪](../concept/gradient-clipping.md)。
- **z-loss**：在 softmax 分母的对数上施加惩罚，抑制 logits 整体幅度漂移，PaLM 等模型采用过；成本极低，对防止「logits 整体膨胀」很有效[^pretrain-stability]。
- **QK-norm**：在计算注意力分数前对 query 与 key 做归一化，直接掐掉 logits 无界增长的通路；类似思路还有对注意力输出做缩放、对残差分支加范数约束。实践中这类结构性手段往往比事后调学习率更可靠[^pretrain-stability]。
- **配置侧手段**：更长的 warmup、更保守的峰值学习率、对 embedding 层单独降学习率、把敏感算子留在 FP32[^pretrain-stability]。
- **事后处置的四步组合**（来自上述案例）：回滚到异常发生前的检查点并跳过含问题样本的数据段；把峰值学习率下调一档并延长预热；收紧梯度裁剪阈值；给 loss scale 增加「连续下调即暂停」的保护；同时在数据入口恢复长度上限并新增格式校验[^pretrain-loss-spike-case]。各步的具体阈值原文未给出。

# 排查入口

原文主张预防优于抢救，把稳定性当作训练前的设计项而非出事后的调试项，可操作的三条是[^pretrain-stability]：

1. 在确定最终规模之前，先用目标配置跑一次「压力短跑」，只跑几百到上千步，观察梯度范数与激活最大值是否平稳。
2. 把学习率曲线定成可复现的脚本而非手改，任何一次调整都留下记录，事后才能定位是哪次改动引入的不稳定。
3. 在数据侧加一道异常样本拦截（超长重复串、极端符号比例、编码错误），成本很低但能消掉相当一部分 spike 源；经验上很多「模型不稳定」最终追到的是数据管道里一个新上线的过滤规则出了岔子。

真正发生 spike 时，第一反应不该是继续跑，而是回滚：从最近的检查点恢复（通常往前退几百到上千步，避开被污染的数据段），跳过出问题的那批数据（skip data），再重新前进；跳过多少步没有定论，工程上常按「回滚步数的若干倍」试，观察是否复发[^pretrain-stability]。具体操作见 [训练稳定性回滚流程](../procedure/training-stability-rollback.md)。若异常表现为节点级或通信级错误，另见 [分布式训练故障](../concept/distributed-training-failures.md)。

案例中的排查顺序是「越靠近数据越先看」，可作为默认次序[^pretrain-loss-spike-case]：

1. 查数据批次：把出问题窗口的样本逐条取出，找长度处于分位数极高端、格式异常的长文档（编码错乱、超长无换行片段）。
2. 核对学习率与预热：曲线本身没有跳变，但此时正处于峰值平台，异常更新会被放大。
3. 查混合精度：loss scale 在大梯度冲击下反复下调，说明上溢确实发生过，而动态缩放的重试机制掩盖了第一次溢出。
4. 查通信与并行切分：逐卡比对梯度范数，若没有某个并行组独坏，即可排除切分错位与集合通信不一致。
5. 查坏样本与重复样本：统计最近若干批次的重复率，确认是否存在大规模重复，把问题收敛到少数长文档上。

# 恢复判据

案例给出的验收标准是三项同时满足，只盯 loss 一项很容易误判[^pretrain-loss-spike-case]：

1. loss 曲线重新贴合对照实验的走势；
2. 裁剪前梯度范数的中位数与高分位数回到基线带内；
3. 各层激活最大值不再单调爬升。

# 监控指标

至少要持续记录以下曲线[^pretrain-stability]：

- 梯度范数（裁剪前的原始值，裁剪后的值会掩盖问题）
- 更新范数与参数范数之比（突然变大说明步长失控）
- 各层激活的最大绝对值（定位是哪一层先炸）
- loss scale（FP16 训练时）
- 注意力熵

案例在此基础上固定记录裁剪前梯度范数的分位数、各层激活的最大绝对值、loss scale 的变化与跳步次数，并为「连续若干步梯度范数超出基线数倍」设置自动暂停；数据侧建立门禁，长度分位数、重复率、编码异常比例、符号与数字占比任一越界即拦截并留样[^pretrain-loss-spike-case]。

# 复盘要点

案例把可复用的判断压缩成几条[^pretrain-loss-spike-case]：

- 抬升后不回落就不是抖动，先回滚再分析；
- 排查从数据开始，再往超参与数值走；
- 梯度、激活、loss scale 三条曲线要对齐到同一时间轴看前兆；
- 过滤规则的任何放宽都当作风险变更来评审；
- 恢复的判据要包含梯度与激活，不能只看 loss；
- 把「跳过坏数据」做成常规能力，而不是临时写的脚本。

[^pretrain-stability]: 16-pretrain-stability.md —《训练稳定性：loss spike、梯度裁剪与重启》
[^pretrain-loss-spike-case]: 84-case-pretrain-loss-spike.md —《一次预训练 loss spike 的排查与恢复复盘》
