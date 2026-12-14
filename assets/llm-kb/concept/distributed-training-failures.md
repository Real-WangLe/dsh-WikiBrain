---
type: Concept
title: 分布式训练常见故障：straggler、OOM 与 checkpoint 一致性
description: 同步步被慢卡拖累、显存溢出常由序列变长或激活未重计算引起，以及分片 checkpoint 必须与并行拓扑对应、保存完整状态并支持 reshard；补充网卡降速造成的整机慢节点、张量并行跨机放大延迟敏感小消息、数据预处理 CPU 打满，以及按总时长约 10% 预留失败与重启损耗。
tags:
  - 分布式训练
  - 故障排查
  - 显存
  - checkpoint
  - MoE
  - 专家并行
  - 成本估算
  - 早期评测
  - 慢节点
  - 网卡降速
  - 数据加载
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:50:24+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T09:47:47+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:12:20+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:23:58+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T15:08:56+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:05+08:00
  - by: human:reviewer
    at: 2026-12-14T13:55:38+08:00
  - by: human:reviewer
    at: 2026-12-14T15:16:25+08:00
x-wiki-brain-content-hash: sha256:afe8bc831e4e175f0bc21f3b6d9e6fc66fdcf6c17868c9682c4947cdf6afd44b
sources:
  - id: gpu-util-drop-case
    resource: /raw/86-case-gpu-utilization-drop.md
    title: 86-case-gpu-utilization-drop.md
  - id: pretrain-checkpoint-eval
    resource: /raw/20-pretrain-checkpoint-eval.md
    title: 20-pretrain-checkpoint-eval.md
  - id: token-budget
    resource: /raw/18-pretrain-token-budget.md
    title: 18-pretrain-token-budget.md
  - id: moe-sparse-activation
    resource: /raw/03-arch-moe.md
    title: 03-arch-moe.md
  - id: dist-train
    resource: /raw/13-pretrain-distributed.md
    title: 13-pretrain-distributed.md
---

# 分布式训练常见故障：straggler、OOM 与 checkpoint 一致性

# 现象

- **straggler（慢卡）**：某张卡因降频、显存换页或数据加载慢而拖慢整个同步步，木桶效应直接吃掉吞吐，表现为周期性卡顿[^dist-train]。
- **OOM（显存溢出）**：训练中途显存不足，往往并不是模型本身太大[^dist-train]。
- **checkpoint 一致性故障**：分片保存的 checkpoint 在恢复时读不出来；或能恢复但 loss 出现跳变[^dist-train]。
- **checkpoint 写入拖垮集群**：同步写盘时整个集群要空转几十秒，表现为周期性停顿[^pretrain-checkpoint-eval]。
- **恢复后曲线不连续**：只存了参数、没存优化器状态与数据加载器位置时，恢复后的 loss 与原始曲线对不上[^pretrain-checkpoint-eval]。
- **中途评测的假信号**：小样本评测对提示格式、示例顺序、解码参数极其敏感，同一检查点两次评测可能差出好几个百分点，这种差异往往大于真实进步[^pretrain-checkpoint-eval]。
- **吞吐整体偏低**：选错并行方式时，GPU 利用率可能从一半掉到个位数[^dist-train]。
- **MoE 的长尾延迟**：一个 batch 里只要有一个专家过载，整批就要等它；负载不均直接表现为长尾延迟，而平均值看起来正常[^moe-sparse-activation]。
- **MoE 的 token 丢弃**：训练时每个专家能处理的 token 数由容量因子决定，容量 ≈ 容量因子 × 总 token 数 / 专家数，超出容量的 token 会被丢弃、直接走残差绕过该层[^moe-sparse-activation]。
- **工期被低估**：大规模训练中节点故障是常态，从检查点回滚会重复计算若干步，工程上通常按总时长的百分之十上下预留失败与重启损耗[^token-budget]。
- **整机一致的慢节点**：一台机器的八张卡利用率普遍偏低、其余机器正常，step time 的 p50 与 p99 同时上移且 p99 与 p50 的比值明显变大，说明不是均匀降速而是有局部在周期性等待[^gpu-util-drop-case]。
- **吞吐阶梯式下滑**：某任务吞吐两天内降到原来的三分之一，step time 从一秒出头涨到三秒多并出现锯齿，利用率均值从九成掉到三成左右；显存占用没有异常升高，没有 OOM、没有进程崩溃，损失曲线仍按原趋势下降，纯粹是「算得更慢」[^gpu-util-drop-case]。

# 可能原因

- straggler 的诱因是单卡侧的降频、显存换页或数据加载慢，而非并行策略本身；由于同步步要等最慢的一张卡，单点劣化会放大为全局周期性卡顿[^dist-train]。
- OOM 的常见诱因是序列变长、micro-batch 变大，或激活未重计算，而不是参数规模本身[^dist-train]。
- checkpoint 读不出来：分片保存必须与并行拓扑严格对应，恢复时 TP/PP 布局变了就读不出来，需要专门的 reshard 工具[^dist-train]。
- 恢复后 loss 跳变：未同时保存优化器状态与数据加载器位置[^dist-train]。
- checkpoint 频率难定：要在单次写入耗时、可容忍的损失步数、存储成本三者之间权衡，只按单一维度设定就会顾此失彼[^pretrain-checkpoint-eval]。
- 写入被中断留下半个分片：缺少原子性保证，先写临时目录、校验通过后再改名的流程没做[^pretrain-checkpoint-eval]。
- 备份不可用：恢复演练被普遍省略，而没演练过的备份等于没有备份[^pretrain-checkpoint-eval]。
- 评测结论不可信：除 few-shot 波动外，训练语料混入测试题会造成基准污染，分数虚高且随训练单调上升；能力涌现是非线性的，用早期检查点曲线外推容易得出「永远不会具备」的错误结论[^pretrain-checkpoint-eval]。
- 评测挤占训练算力：评测与训练抢卡时若直接打断训练，或全量跑完整 benchmark，评测算力占比会失控[^pretrain-checkpoint-eval]。
- 通信瓶颈：一是集合通信的规模效应，all-reduce 耗时随参与者数量增长，跨机 IB 网络带宽比 NVLink 低一个数量级左右；二是并行度组合与模型形状不匹配，出现「切不干净」的余数或负载不均[^dist-train]。
- 流水并行气泡：同一时刻只有部分卡在算，气泡比例大致与「流水段数减一」除以「micro-batch 数」相关，micro-batch 太少时气泡显著[^dist-train]。
- 有效利用率被压低：有效利用率（Model FLOPs Utilization, MFU）在通信与重计算良好的配置下常见为三到五成，长序列、跨机带宽差、频繁 checkpoint 都会把它压低，于是实际工期远长于按峰值算出的理论最短时间[^token-budget]。
- MoE 的专家并行通信：不同专家放在不同设备上，token 需要通过网络发送到对应设备再取回，形成 all-to-all 通信；通信量与「每 token 选中的专家数 × hidden 维度」成正比，跨节点时会成为瓶颈[^moe-sparse-activation]。
- MoE 的路由塌缩（赢者通吃）：路由器把大部分 token 都发给少数几个专家时，热门专家过载丢 token、冷门专家几乎不更新，训练效率崩掉[^moe-sparse-activation]。
- MoE 的训练不稳定：路由是离散选择，梯度只能通过被选中专家的门控权重回传；加上辅助损失、容量截断和混合精度，MoE 对超参比稠密模型敏感得多，多数实现会用 FP32 计算路由分数[^moe-sparse-activation]。
- MoE 的显存与 checkpoint 体积：所有专家都必须常驻显存或可快速换入，checkpoint 体积按总参数量算，微调与量化工具链对 MoE 的支持常落后于稠密模型[^moe-sparse-activation]。
- 用「总参数」估算 MoE 的算力与显存是最常见的错误：算力看激活参数，显存看总参数[^moe-sparse-activation]。
- 网卡协商速率掉到低位：这是慢性故障，不报警、不影响正确性，只降性能；实测带宽只有同批机器的几分之一，单看均值利用率很难发现[^gpu-util-drop-case]。
- 张量并行被摆在跨机位置：张量并行的集合通信消息小、频次高、对延迟敏感，跨机后有效带宽下降，这部分开销被放大成主要矛盾[^gpu-util-drop-case]。
- 数据预处理把 CPU 打满：解码与拼接是单线程字符串操作，进程数按卡数一比一配，遇到长文档会卡住几十毫秒，消费端只能等；显存没满，卡却在等数据[^gpu-util-drop-case]。
- 多条线叠加：任何一条单独出现大概只造成一到两成的损失，叠在一起利用率就从九成掉到三成[^gpu-util-drop-case]。

# 排查入口

1. 先确认并行策略是否与互联条件匹配：TP 通信频繁、延迟敏感，通常限制在单机内跑在 NVLink 这类高带宽互联上，跨机做 TP 往往得不偿失；PP 只传激活值、对带宽要求低；最外层再做 DP[^dist-train]。参见 [并行策略（DP/TP/PP）](../concept/parallelism-strategies.md)。
2. 检查冗余状态是否已切开：纯 DP 每张卡都存一份参数、梯度和优化器状态，可用 ZeRO 分阶段消除冗余（第一阶段切优化器状态、第二阶段切梯度、第三阶段连参数一起切），FSDP 大体对应 ZeRO-3 的思路[^dist-train]。参见 [ZeRO 与 FSDP](../concept/zero-fsdp.md)。
3. 针对 straggler 逐卡核对降频、显存换页与数据加载耗时，定位拖慢同步步的那张卡[^dist-train]。
4. 针对 OOM 先查序列长度、micro-batch 大小与激活重计算配置，再考虑模型切分[^dist-train]。
5. 针对 checkpoint，先在小规模上跑通「保存—杀进程—恢复—loss 连续」这条链路，再放大规模[^dist-train]。
6. 把每一步的通信时间、显存峰值、模型浮点利用率（MFU）打进监控，比事后猜瓶颈有效得多[^dist-train]。
7. 若瓶颈在通信，优先做通信与计算的重叠：反向传播时梯度分桶、算完一层就发一层；FSDP 的参数预取提前 all-gather 下一层权重；PP 的 1F1B 调度本身带有重叠语义[^dist-train]。
8. 冒烟测试流程见 [分布式训练冒烟测试](../procedure/distributed-training-smoke-test.md)。
9. 估算工期时，先算出理论最短时间再乘以二到三倍，并额外按总时长的百分之十上下预留失败与重启损耗；口径与换算（FLOPs 与 TFLOPS、GB 与 GiB、token 总量与采样次数）要写在同一张表里以便复算[^token-budget]。参见 [训练成本估算](../concept/training-cost-estimation.md)。
10. 若模型是 MoE，先看路由是否塌缩：检查负载均衡损失与路由器 z-loss 的权重、容量因子设置，以及是否出现大量 token 丢弃；辅助损失权重太大时路由会被强行摊平、专家失去专业化，模型退化成「多个小 FFN 的平均」[^moe-sparse-activation]。参见 [MoE 负载均衡](../concept/moe-load-balancing.md)。
11. 若 MoE 跨节点变慢，按专家并行链路排查 all-to-all：确认每 token 选中的专家数（常见 k = 1 或 2）与 hidden 维度带来的通信量，并检查专家是否被均匀分布到各设备[^moe-sparse-activation]。参见 [MoE 专家并行](../concept/moe-expert-parallelism.md)。
12. 估算 MoE 显存与 checkpoint 容量时按总参数量算，不要按激活参数算；装不下总参数就得走专家卸载，延迟不可控[^moe-sparse-activation]。
13. 自建 MoE 训练时，先用小规模实验确认路由不会塌缩，再放大规模[^moe-sparse-activation]。
14. 定 checkpoint 频率时同时设按步数（如每几百到几千步）与按时间（如每小时）双触发，保留最近若干个滚动快照，外加若干里程碑快照长期保留[^pretrain-checkpoint-eval]。
15. 写入必须异步：先把状态拷到主机内存或本地高速盘，再由后台线程写远端存储，避免一次同步写盘让整个集群空转几十秒[^pretrain-checkpoint-eval]。
16. 按完整性清单逐项核对保存内容：参数、优化器状态、学习率调度器的位置、数据加载器的采样位置与随机数状态，缺一项就无法做到「恢复后曲线连续」[^pretrain-checkpoint-eval]。
17. 给写入加原子性保证：先写临时目录、校验通过后再改名，避免留下半个分片[^pretrain-checkpoint-eval]。
18. 并行度可能变化时，用分片重映射（reshard）工具恢复；FSDP、Megatron 一类框架都自带这类能力[^pretrain-checkpoint-eval]。
19. 定期在空闲资源上真实恢复一次、跑上几百步，确认 loss 与原始曲线贴合；没演练过的备份等于没有备份[^pretrain-checkpoint-eval]。
20. 中途评测只定位为「发现异常」而非「预测终点」，它更适合回答「这一版数据配方有没有让某类能力掉下去」[^pretrain-checkpoint-eval]。
21. 固定一份「评测小抄」：固定的提示模板、固定的样本子集、固定的解码参数，每次只换模型，避免「换了评测脚本导致分数跳变」的假信号；同时记录每个领域的 loss，总 loss 平稳而某一领域突然抬升通常意味着配比或数据源出了问题[^pretrain-checkpoint-eval]。
22. 用便宜稳定的代理指标做高频监控：固定子集的验证困惑度（按领域拆分）、小规模上下文学习准确率、短代码补全通过率、简单算术与格式遵循成功率[^pretrain-checkpoint-eval]。
23. 控制评测算力占比在个位数百分比：采样而非全量、分层频率（代理任务每几百步跑、完整 benchmark 只在里程碑跑）、评测与训练抢卡时宁可让评测排队也不打断训练[^pretrain-checkpoint-eval]。
24. 把「是否继续训练」的决策点提前写清楚，例如某代理指标连续若干次评测低于基线、或某领域验证损失异常上升就触发人工复核，避免曲线不好看时凭情绪决定停或不停[^pretrain-checkpoint-eval]。
25. 先分清变慢是均匀还是长尾：拉 step time 的 p50 与 p99，长尾通常指向单机或单链路[^gpu-util-drop-case]。
26. 逐机逐卡看利用率，先定位「哪一台」，再问「为什么」；整机一致地慢而非个别卡降频，符合链路瓶颈[^gpu-util-drop-case]。
27. 集合通信自检要逐对机器跑，协商速率与实测带宽都看，网卡降速不会自己报警；修复后把带宽基线存成回归基线[^gpu-util-drop-case]。
28. 把并行切分画到机器拓扑上，检查延迟敏感的张量并行是否跨了机；跨机只走流水并行与数据并行，让高延迟链路只承载点对点激活与低频梯度归约[^gpu-util-drop-case]。参见 [3D 并行与通信瓶颈](../concept/3d-parallelism-and-communication.md)。
29. 数据侧先算产出速率与消费速率的比值，再看 CPU 是否饱和；显存不满不代表卡在算，可把分词与拼接里最重的部分搬进 GPU 侧算子、加大预取深度、按长度分桶[^gpu-util-drop-case]。
30. 检查点与日志的 IO 单独测，用拉长保存间隔判断它是主因还是叠加项；该案例中放宽到千步级并改为异步落盘后，均值只回升一点[^gpu-util-drop-case]。
31. 修复后把带宽基线、step time 分位数、通信占比、加载等待四项固化成常态监控[^gpu-util-drop-case]。

检查点与评测的完整策略见 [预训练检查点与早期评测](../source/pretrain-checkpoint-eval.md)。

跨机慢节点的完整复盘见 [GPU 利用率从九成掉到三成：一次跨机训练的排查复盘](../case/gpu-utilization-drop-cross-machine.md)。

[^dist-train]: 13-pretrain-distributed.md，「常见故障」「3D 并行与通信瓶颈」「通信与计算的重叠」「ZeRO 与 FSDP：把冗余状态切开」各节
[^moe-sparse-activation]: 03-arch-moe.md，「容量因子、token 丢弃与负载均衡」「为什么稀疏激活能省计算」「工程难点」「实践建议」「常见误区」各节
[^token-budget]: 18-pretrain-token-budget.md，「时间与并行效率」「口径与换算」两节
[^pretrain-checkpoint-eval]: 20-pretrain-checkpoint-eval.md，「检查点策略」「中途评测的局限」「用小规模代理任务监控」「成本控制」各节
[^gpu-util-drop-case]: 86-case-gpu-utilization-drop.md，「症状与观测」「排查顺序」「根因」「处置与验证」「可复用清单」各节
