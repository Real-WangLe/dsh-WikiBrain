---
type: Procedure
title: 分布式训练冒烟检查：保存—恢复与监控
description: 先用小规模跑通保存、杀进程、恢复且 loss 连续的链路，再放大规模；补充异步写入、完整状态、分片重映射与定期恢复演练，并把通信时间、显存峰值、MFU、逐对带宽基线、step time 分位数、通信占比与加载等待纳入监控。
tags:
  - 分布式训练
  - 冒烟检查
  - checkpoint
  - 恢复演练
  - 代理评测
  - 监控
  - 成本估算
  - MFU
  - 跨机带宽
  - step time 分位数
  - 通信占比
  - 数据加载
  - 排障
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:50:24+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T10:12:20+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:23:58+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T15:08:56+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:22+08:00
  - by: human:reviewer
    at: 2026-12-14T13:59:09+08:00
  - by: human:reviewer
    at: 2026-12-14T15:16:58+08:00
x-wiki-brain-content-hash: sha256:8b174d53903a088a466e019dd44eb6f54771e8d38607069315b55b9a1fe4b9fe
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
  - id: dist-train
    resource: /raw/13-pretrain-distributed.md
    title: 13-pretrain-distributed.md
---

# 分布式训练冒烟检查：保存—恢复与监控

# 适用条件

在把训练规模放大到成百上千张加速卡之前，先用小规模验证整条链路是否成立。原文的实践建议是：先用小规模跑通「保存—杀进程—恢复—loss 连续」这条链路，再放大规模[^dist-train]。

本流程适用于以下情形：

- 刚选定并行方式（数据并行 / 张量并行 / 流水并行 / ZeRO / FSDP 或 3D 组合），需要确认配置能真正跑起来[^dist-train]。并行组合与通信代价的对应关系见 [3D 并行与通信](../concept/3d-parallelism-and-communication.md)。
- 更换了并行拓扑（例如 TP/PP 布局调整），需要确认旧 checkpoint 还能读出来[^dist-train]。
- 训练吞吐不达预期，需要先建立基线监控，再判断瓶颈在通信还是计算[^dist-train]。
- 立项阶段需要先判断方案是否可行、预算是否够用，可先按 [训练成本估算](../concept/training-cost-estimation.md) 的口径做粗算，再进入冒烟[^token-budget]。
- 需要把检查点策略与中途评测一起定下来：检查点保住「能回得去」，早期评测提供「看得见」的信号，两者合起来才能把一次豪赌变成可管理的迭代过程[^pretrain-checkpoint-eval]。资料出处见 [20-pretrain-checkpoint-eval.md](../source/pretrain-checkpoint-eval.md)。
- 已经进入稳定期的任务出现利用率下滑，需要判断是均匀降速还是局部等待；这类现场可对照 [GPU 利用率跨机下降排查案例](../case/gpu-utilization-drop-cross-machine.md) 的排查顺序[^gpu-util-drop-case]。

# 步骤

1. 先做成本与可行性粗算，再动手写代码。算力按 `C ≈ 6 · N · D` 估算：一次前向约 2ND FLOPs、反向约 4ND；开启激活重计算时反向要多算一次前向，系数从 6 抬到接近 8；混合专家模型按激活参数量而非总参数量计算主算力[^token-budget]。
2. 估算显存。混合精度 + Adam 训练时每参数状态约 16 字节（BF16 权重 2 字节、BF16 梯度 2 字节、FP32 主权重 4 字节、Adam 一阶与二阶矩各 4 字节），一个 70B 模型仅状态就接近 1.1 TB，必然要分片；剩下的显存给激活值，一般先算状态占用，再给激活留出与状态同量级甚至更多的余量[^token-budget]。
3. 选定并行策略并记录拓扑。数据并行切 batch、每卡持有完整模型副本；张量并行切单层内的矩阵乘，通信频繁、延迟敏感，通常限制在单机内跑在 NVLink 这类高带宽互联上；流水并行切层，相邻阶段之间只传激活值[^dist-train]。把实际采用的组合（例如机内 TP、跨机 PP、最外层 DP）写进配置并留档[^dist-train]。
4. 把并行切分画到机器拓扑上，逐条检查延迟敏感的张量并行是否跨了机。案例中的切分是张量并行 8 路跨两台机器（每机 4 卡）、流水并行 2 段、数据并行 4 路，共 64 张卡、8 台机器各 8 卡；张量并行恰好切在两台机器之间，每层都要跨机通信，把本该留在机内的密集小消息推到了最慢的链路上[^gpu-util-drop-case]。
5. 用小规模配置启动训练，确认能正常前向、反向并产生 loss 曲线[^dist-train]。
6. 定下检查点频率。频率上要权衡三件事：单次写入耗时、可容忍的损失步数、存储成本；常见做法是按步数（如每几百到几千步）与按时间（如每小时）双触发，保留最近若干个滚动快照，外加若干里程碑快照长期保留[^pretrain-checkpoint-eval]。
7. 触发一次 checkpoint 保存。注意分片保存必须与并行拓扑严格对应，同时要保存优化器状态与数据加载器位置，否则恢复后 loss 会跳变[^dist-train]。完整性上还要带上学习率调度器的位置与随机数状态，缺一项就无法做到「恢复后曲线连续」[^pretrain-checkpoint-eval]。
8. 把写入做成异步。先把状态拷到主机内存或本地高速盘，再由后台线程写远端存储；同步写盘会让整个集群空转几十秒[^pretrain-checkpoint-eval]。
9. 给写入加原子性保证。写入过程本身也可能被中断，应先写临时目录、校验通过后再改名，避免留下半个分片[^pretrain-checkpoint-eval]。
10. 杀掉训练进程，模拟真实中断[^dist-train]。
11. 从该 checkpoint 恢复训练，检查 loss 是否连续。若并行拓扑发生变化（TP/PP 布局变了），分片 checkpoint 会读不出来，需要专门的分片重映射（reshard）工具；FSDP、Megatron 一类框架都自带这类能力[^dist-train][^pretrain-checkpoint-eval]。
12. 做一次恢复演练。定期在空闲资源上真实恢复一次、跑上几百步，确认 loss 与原始曲线贴合；没演练过的备份，等于没有备份[^pretrain-checkpoint-eval]。
13. 确认恢复链路无误后，再逐步放大规模[^dist-train]。
14. 在每一步把通信时间、显存峰值、模型浮点利用率（Model FLOPs Utilization, MFU）打进监控[^dist-train]。原文强调这比事后猜瓶颈有效得多[^dist-train]。MFU 在通信与重计算良好的配置下常见为三到五成，长序列、跨机带宽差、频繁 checkpoint 都会把它压低[^token-budget]。
15. 监控不要只看均值，要同时拉 step time 的 p50 与 p99。案例中 step time 从一秒出头涨到三秒多且出现锯齿，p50 与 p99 同时上移、且 p99 与 p50 的比值明显变大，说明不是均匀降速，而是有局部在周期性等待[^gpu-util-drop-case]。
16. 逐机逐卡看利用率，先定位「哪一台」，再问「为什么」。案例中有一台机器的八张卡利用率普遍偏低、其余正常，属于整机一致地慢而非个别卡降频，符合链路瓶颈[^gpu-util-drop-case]。
17. 把集合通信自检逐对机器跑一遍，协商速率与实测带宽都要看。案例中那台机器网卡协商速率掉到低位，实测带宽只有同批机器的几分之一；网卡降速不会自己报警，不主动测就发现不了[^gpu-util-drop-case]。修复后重跑带宽自检并存成回归基线[^gpu-util-drop-case]。
18. 数据侧先算产出速率与消费速率的比值，再看 CPU 是否饱和。案例中解码与拼接是单线程字符串操作、进程数按卡数一比一配，遇到长文档会卡住几十毫秒，部分预处理进程 CPU 已打满；显存没满不代表卡在算[^gpu-util-drop-case]。
19. 检查点与日志的 IO 单独测，用拉长间隔判断它是主因还是叠加项。案例中落盘期间 step time 确有尖峰，但拉长保存间隔后均值只回升一点，说明它是叠加项而非主因[^gpu-util-drop-case]。
20. 搭一套便宜的代理评测。中途评测的定位应是「发现异常」而非「预测终点」[^pretrain-checkpoint-eval]。代理指标取固定子集的分领域验证困惑度、小规模上下文学习准确率、短代码补全的通过率、简单算术与格式遵循的成功率，这些任务样本少、方差可控，适合高频跑[^pretrain-checkpoint-eval]。具体做法见 [预训练代理评测](../procedure/pretraining-proxy-evaluation.md)。
21. 固定一份「评测小抄」：固定的提示模板、固定的样本子集、固定的解码参数，每次只换模型；任何改动都在这份小抄上对比，避免「换了评测脚本导致分数跳变」的假信号[^pretrain-checkpoint-eval]。同时记录每个领域的 loss，因为总 loss 平稳而某一领域突然抬升，通常意味着配比或数据源出了问题[^pretrain-checkpoint-eval]。
22. 控制评测成本。评测的算力占比应控制在个位数百分比，靠三件事实现：采样而非全量（每个基准取固定子集）、分层频率（便宜的代理任务每几百步跑，完整 benchmark 只在里程碑跑）、并行化（评测与训练抢卡时，宁可让评测排队，也不要打断训练）[^pretrain-checkpoint-eval]。
23. 把「是否继续训练」的决策点提前写清楚：例如某代理指标连续若干次评测低于基线、或某领域验证损失异常上升，就触发人工复核；判断标准前置，能避免在曲线不好看时凭情绪决定停或不停[^pretrain-checkpoint-eval]。
24. 用监控数据反推工期。总 FLOPs 除以「卡数 × 单卡峰值 × 有效利用率」就是训练时长；算出理论最短时间后乘以二到三倍作为工期估计，比按峰值算更接近现实[^token-budget]。
25. 单独预留失败与重启损耗。大规模训练中节点故障是常态，从检查点回滚会重复计算若干步，工程上通常按总时长的百分之十上下预留[^token-budget]。
26. 依据监控数据判断瓶颈位置：集合通信的规模效应（all-reduce 耗时随参与者数量增长，跨机 IB 带宽比 NVLink 低一个数量级左右），或并行度组合与模型形状不匹配导致的「切不干净」余数与负载不均[^dist-train]。案例中通信占比从两成多升到五成以上，是定位通信瓶颈的直接信号[^gpu-util-drop-case]。
27. 若瓶颈在通信，按 [通信与计算的重叠](../concept/communication-computation-overlap.md) 中的手段（梯度分桶、FSDP 参数预取、PP 的 1F1B 调度）尝试把通信藏进计算里[^dist-train]。
28. 冒烟过程中出现的异常现象，对照 [分布式训练常见故障](../concept/distributed-training-failures.md) 逐项排查[^dist-train]。

# 注意

- 选错并行方式代价很大：原文指出 GPU 利用率可能从一半掉到个位数[^dist-train]。
- 检查点频率不是越密越好：单次写入耗时、可容忍的损失步数、存储成本三者要一起权衡，滚动快照与里程碑快照分开保留[^pretrain-checkpoint-eval]。
- 同步写盘是隐形停摆：一次同步写盘会让整个集群空转几十秒，必须改成「先落主机内存或本地盘、后台线程写远端」的异步路径[^pretrain-checkpoint-eval]。
- 只存参数等于没存全：优化器状态、学习率调度器位置、数据加载器采样位置与随机数状态缺一项，恢复后曲线就接不上[^pretrain-checkpoint-eval]。
- 分片检查点与并行布局强绑定：并行度一变就要 reshard，冒烟阶段就应把「换拓扑后能否恢复」纳入验证[^pretrain-checkpoint-eval]。
- 中途评测有三个系统性陷阱：few-shot 波动大（同一检查点两次评测可能差出好几个百分点，这种差异往往大于真实进步）、基准污染（训练语料混入测试题，分数虚高且随训练单调上升）、能力涌现的非线性（用早期检查点曲线外推，容易得出「永远不会具备」的错误结论）[^pretrain-checkpoint-eval]。
- 评测算力占比控制在个位数百分比，靠采样、分层频率与并行化实现；宁可让评测排队，也不要打断训练[^pretrain-checkpoint-eval]。
- 流水并行存在「气泡」：同一时刻只有部分卡在算。缓解手段是把一个 batch 切成多个 micro-batch，用 1F1B 一类调度让前后阶段重叠；气泡比例大致与「流水段数减一」除以「micro-batch 数」相关，micro-batch 越多、气泡越小[^dist-train]。
- ZeRO 第三阶段每步都要 all-gather 参数、用完即弃，通信量明显上升；FSDP 大体对应 ZeRO-3 的思路，前向和反向时按需 all-gather，反向结束后用 reduce-scatter 归还梯度[^dist-train]。冒烟时应把这一通信开销计入监控。
- OOM 往往不是模型太大，而是序列变长、micro-batch 变大或激活未重计算[^dist-train]。激活重计算用时间换显存，通常能把激活占用降一个数量级[^token-budget]；冒烟阶段就要把显存峰值记录下来，作为放大规模的依据。
- 数据并行度越高，等效 batch 越大，可能需要相应调大学习率或做梯度累积的反向权衡[^dist-train]。
- straggler（某张卡因降频、显存换页或数据加载慢而拖慢整个同步步）表现为周期性卡顿，木桶效应直接吃掉吞吐[^dist-train]。冒烟阶段的小规模运行不一定能暴露，放大后需重点观察。
- MFU 不要按峰值假设。常见区间是三到五成，按峰值算出的时间会系统性偏乐观[^token-budget]。
- 估算出错往往不在公式而在口径：算力用 FLOPs 而硬件规格常写 TFLOPS（每秒万亿次），换算时要乘时间；显存写 GB 还是 GiB 差百分之七；token 数是语料总量还是实际被采样的次数（多 epoch 时两者不同）；参数量算不算嵌入层与词表投影，在几亿参数的小模型上差别可达一成[^token-budget]。把口径、换算与假设写在同一张表里，任何数字都能被第三方复算[^token-budget]。
- 规划建议：先用小规模模型把数据配方与超参定下来，再按缩放定律外推大模型预算；把参数量、token 数、卡数、MFU、单价逐项写成可复算的式子，任何一项变动都能立刻看到总价变化[^token-budget]。
- 慢节点是慢性故障：网卡降速不报警、不影响正确性，只降性能；损失曲线仍按原趋势下降，说明数值没问题，纯粹是「算得更慢」[^gpu-util-drop-case]。
- 小消息通信最吃亏：张量并行的集合通信消息小、频次高、对延迟敏感，跨机后有效带宽下降，这部分开销会被放大成主要矛盾[^gpu-util-drop-case]。
- 多条原因会叠加：案例中网卡降速、张量并行跨机、数据预处理打满 CPU 三条线叠加，任何一条单独出现大概只造成一到两成的损失，叠在一起利用率就从九成掉到三成[^gpu-util-drop-case]。
- 修复后要把四项固化成常态监控：带宽基线、step time 分位数、通信占比、加载等待[^gpu-util-drop-case]。案例的验收标准是 step time 的 p50 与 p99 一起回到扩容前水平、通信占比从五成以上回落到两成多、加载等待接近零、连续跑满一个保存周期尖峰不再拖累均值[^gpu-util-drop-case]。
- 原文未给出具体的规模数值、micro-batch 数量、监控阈值、检查点保留个数与 MFU 目标值，实施时应按实际集群条件确定。

[^dist-train]: 13-pretrain-distributed.md，《分布式训练：数据/张量/流水并行与 ZeRO、FSDP》——「常见故障」与「实践建议」段落。
[^token-budget]: 18-pretrain-token-budget.md，《token 预算与训练成本估算》——「算力：6ND 近似」「显存：每参数多少字节」「时间与并行效率」「口径与换算」「预算怎么分配」段落。
[^pretrain-checkpoint-eval]: 20-pretrain-checkpoint-eval.md，《预训练过程中的检查点与早期评测》——「检查点策略」「中途评测的局限」「用小规模代理任务监控」「成本控制」段落。
[^gpu-util-drop-case]: 86-case-gpu-utilization-drop.md，《GPU 利用率从九成掉到三成：一次跨机训练的排查复盘》——「背景」「症状与观测」「排查顺序」「根因」「处置与验证」「可复用清单」段落。
