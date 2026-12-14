---
type: Concept
title: 预训练数据流水线的常见误区
description: 预训练数据流水线的常见误区：清洗越狠越好、只做文档级去重、配比一次定死，以及数据侧只看显存占用而忽略 CPU 预处理饱和；附一次 loss spike 故障中「过滤规则放宽」的实证。
tags:
  - 预训练数据
  - 数据清洗
  - 去重
  - 数据配比
  - 数据加载
  - GPU 利用率
  - 误区
  - 故障复盘
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-13T23:47:45+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T15:03:03+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T15:08:56+08:00
verified:
  - by: human:reviewer
    at: 2026-12-14T10:58:04+08:00
  - by: human:reviewer
    at: 2026-12-14T15:16:23+08:00
x-wiki-brain-content-hash: sha256:6244469b2646bae679208f08e40bd04dd16ac573d3fd73d166818911c9cbcbf9
sources:
  - id: gpu-util-drop-case
    resource: /raw/86-case-gpu-utilization-drop.md
    title: 86-case-gpu-utilization-drop.md
  - id: pretrain-loss-spike-case
    resource: /raw/84-case-pretrain-loss-spike.md
    title: 84-case-pretrain-loss-spike.md
  - id: pretrain-data-pipeline
    resource: /raw/11-pretrain-data-pipeline.md
    title: 11-pretrain-data-pipeline.md
---

# 预训练数据流水线的常见误区

预训练数据流水线负责把海量原始文本变成可训练的 token 序列，一般分为采集、正文抽取、质量过滤、去重、去污染、配比与打包几个阶段；它决定模型「见过什么」，在算力之外常常是同等规模模型能力差异的主要来源[^pretrain-data-pipeline]。同一套架构与相近算力，换一套数据配方，最终效果可能差出一档[^pretrain-data-pipeline]。本页归纳原文点名的三个误区，以及对应的实践建议，并用一次真实的 loss spike 故障做印证。

数据侧的问题不止于「清洗得对不对」，还包括「喂得够不够快」：一次跨机训练的排查显示，显存没满、损失正常，卡也可能只是在等数据[^gpu-util-drop-case]。

# 现象

## 误区一：清洗越狠越好

把质量过滤当成「越严越干净」，不断加规则、抬阈值。原文指出，过滤过严会让语料偏向百科腔，损失口语与长尾知识[^pretrain-data-pipeline]。质量过滤本身分两层：启发式规则便宜且有效（文档过短、符号与数字占比过高、重复行或重复 n-gram 比例过高、命中垃圾词表、标点缺失都可直接丢弃），模型打分更贵但更准（训练「高质量 vs 低质量」二分类器，正例常取百科、书籍与精选网页，对全量打分后按分位截断；也有用小型语言模型困惑度筛选的做法，困惑度异常高或异常低都可能是噪声）[^pretrain-data-pipeline]。两层手段各有代价，一味收紧会同时削掉长尾。

## 误区二：只做文档级去重

只按文档粒度去重，忽略跨文档的模板化重复[^pretrain-data-pipeline]。原文强调段落级去重往往比文档级更有效，因为同一篇内容常被多处转载与拼接[^pretrain-data-pipeline]。重复数据的危害不只是浪费算力：它会让模型过度记忆少数样本，并放大其中的错误[^pretrain-data-pipeline]。

## 误区三：配比一次定死

领域采样权重（网页、代码、数学、多语、书籍）一次拍定，从不做小规模消融[^pretrain-data-pipeline]。原文指出权重对结果影响明显，常见做法是用小规模代理模型做配比搜索（例如 DoReMi 一类方法），再把结论迁移到大模型，而不是凭直觉定比例[^pretrain-data-pipeline]。

## 误区四：只看显存占用，忽略 CPU 预处理饱和

数据侧的健康度常被简化成「显存有没有满、有没有 OOM」。一次 64 卡（8 台机器各 8 卡）的预训练任务里，显存占用没有异常升高、没有 OOM、也没有进程崩溃或重启，损失曲线仍按原趋势下降，但吞吐两天内降到原来的三分之一，step time 从一秒出头涨到三秒多，利用率均值从九成掉到三成左右[^gpu-util-drop-case]。三条根因之一就是数据预处理把 CPU 打满：解码与拼接是单线程字符串操作，进程数按卡数一比一配，遇到长文档会卡住几十毫秒，消费端只能等[^gpu-util-drop-case]。显存不满不代表卡在算，卡可能正在等数据[^gpu-util-drop-case]。

## 真实故障中的印证：过滤规则放宽

一次中等规模预训练（数十亿到百亿参数区间，中英网页、代码与书籍混合语料）在推进到计划的约三分之一处时出现 loss 上冲且不回落[^pretrain-loss-spike-case]。根因是两条独立因素叠加：数据管道新上线的一条过滤规则放宽了对文档长度的限制，使一批格式异常的长文档（长度处于分位数极高端、编码错乱、超长无换行）进入训练集；这些文档在注意力里产生极端 logits，在峰值学习率下触发上溢，半精度的 loss scale 反复重试之后仍把一次失控的更新放了过去[^pretrain-loss-spike-case]。单看数据或单看学习率都不足以解释，必须两者同时具备才会爆发[^pretrain-loss-spike-case]。这正是「清洗规则」被当成无害微调、而非风险变更的典型后果。

## 真实故障中的印证：显存没满，卡却在等数据

同一次跨机训练里，数据侧只是三条叠加根因之一：网卡降速使跨机带宽掉到同批机器的几分之一，切分又把延迟敏感的张量并行摆在跨机位置，数据预处理再把 CPU 打满[^gpu-util-drop-case]。原文的判断是任何一条单独出现大概只造成一到两成的损失，叠在一起利用率才从九成掉到三成[^gpu-util-drop-case]。这说明数据侧的「喂不饱」很容易被当成次要项而长期挂着，直到与通信问题叠加才暴露。

# 可能原因

- **缺少可观测的规则粒度**：清洗规则若不能单独开关、不统计产出率，就无法判断某条规则到底删掉了什么，只能整体加严[^pretrain-data-pipeline]。
- **阈值直接上全量**：任何阈值若不在固定的小验证集上先看困惑度与下游代理任务就推广，等于拿全量语料做赌注[^pretrain-data-pipeline]。
- **去重粒度选错**：只做文档哈希与 URL 归一化，而近似去重（MinHash 加 LSH，以 n-gram 集合的 Jaccard 相似度判定，或用后缀数组找长公共子串）与段落级去重未启用，转载拼接的重复就漏掉了[^pretrain-data-pipeline]。
- **数据版本不可追溯**：数据版本号不写进训练配置，结果无法复现[^pretrain-data-pipeline]。
- **上游元数据缺失**：采集阶段未为每条记录保留来源 URL、抓取时间与许可证标签，许可不清的来源也未排除，这一层缺失后面再精细的清洗也补不回来[^pretrain-data-pipeline]。
- **过滤规则放宽未按风险变更评审**：长度上限之类的规则一旦放宽，异常长文档会直接进入训练集，并在峰值学习率窗口被放大成数值事故；原文的复盘结论是「过滤规则的任何放宽都当作风险变更来评审」[^pretrain-loss-spike-case]。
- **数据入口缺少门禁**：没有对长度分位数、重复率、编码异常比例、符号与数字占比做拦截与留样，异常样本只能靠事后逐条翻查发现[^pretrain-loss-spike-case]。
- **只盯显存指标判断数据链路健康**：显存占用、OOM 与进程存活都正常，就认为数据侧没问题；实际瓶颈可能在 CPU 预处理，产出速率跟不上消费速率[^gpu-util-drop-case]。
- **预处理进程按卡数一比一配、解码拼接单线程**：遇到长文档会卡住几十毫秒，消费端只能等[^gpu-util-drop-case]。
- **没有把产出速率与消费速率的比值当成指标**：数据侧应先算这个比值，再看 CPU 是否饱和[^gpu-util-drop-case]。

# 排查入口

按原文给出的实践建议逐条核对：

1. **规则可开关**：每条规则都可单独开关并统计产出率[^pretrain-data-pipeline]。
2. **阈值先小验证**：任何阈值先在固定的小验证集上看困惑度与下游代理任务，再决定是否推广[^pretrain-data-pipeline]。
3. **数据版本可复现**：把数据版本号写进训练配置，否则结果无法复现[^pretrain-data-pipeline]。
4. **补齐去重与去污染**：精确去重用 URL 归一化与文档哈希，近似去重上 MinHash+LSH 或后缀数组，并补段落级去重；去污染用 n-gram 重叠检测，命中阈值即剔除或屏蔽，否则评测分数会被系统性高估且难以事后发现[^pretrain-data-pipeline]。
5. **配比做代理搜索**：用小规模代理模型搜索领域权重再迁移，训练末期可考虑退火——把学习率衰减到接近零，同时调高高质量语料（精选网页、教材式文本、代码）的权重[^pretrain-data-pipeline]。
6. **数据侧建门禁**：长度分位数、重复率、编码异常比例、符号与数字占比，任一越界即拦截并留样[^pretrain-loss-spike-case]。
7. **排查顺序从数据开始**：出问题时按「越靠近数据越先看」展开——先取出问题窗口的样本逐条看，再核对学习率与预热、混合精度、通信与并行切分、坏样本与重复样本[^pretrain-loss-spike-case]。若已出现 loss 抬升后不回落，先回滚再分析，具体处置见 [训练稳定性回滚与恢复流程](../procedure/training-stability-rollback.md)，机理见 [Loss spike 与训练稳定性](../concept/loss-spike-and-training-stability.md)。
8. **先算产出速率与消费速率的比值**：数据侧先算这个比值，再看 CPU 是否饱和；显存不满不代表卡在算[^gpu-util-drop-case]。
9. **单独跑一遍流水线测每进程产出速率**：确认 CPU 是否饱和、长文档是否造成阻塞，再判断「喂不饱」是否成立[^gpu-util-drop-case]。
10. **把重活搬走并削长尾**：把分词与拼接里最重的部分搬进 GPU 侧算子，CPU 只做读盘与轻量拼装；加大预取深度、按长度分桶，减少长尾阻塞[^gpu-util-drop-case]。

原文未给出各阶段的具体阈值数值与分位点，落地时需按自有验证集确定。

相关页面：

- [预训练数据流水线（资料摘要）](../source/pretrain-data-pipeline.md)
- [文本清洗与质量过滤](../concept/text-cleaning-quality-filtering.md)
- [数据集去重](../concept/dataset-deduplication.md)
- [数据配比与退火](../concept/data-mixture-and-annealing.md)
- [一次预训练 loss spike 的排查与恢复复盘](../case/pretrain-loss-spike-recovery.md)
- [84-case-pretrain-loss-spike.md（资料摘要）](../source/pretrain-loss-spike-case.md)
- [GPU 利用率从九成掉到三成：一次跨机训练的排查复盘](../case/gpu-utilization-drop-cross-machine.md)
- [分布式训练常见故障](../concept/distributed-training-failures.md)

[^pretrain-data-pipeline]: 11-pretrain-data-pipeline.md，「预训练数据流水线：采集、清洗、去重、配比」全文（采集、清洗、去重、配比与课程、取舍与常见误区各节）
[^pretrain-loss-spike-case]: 84-case-pretrain-loss-spike.md，「一次预训练 loss spike 的排查与恢复复盘」的背景、症状与时间线、排查顺序、根因、处置与验证、后续监控与可复用清单各节
[^gpu-util-drop-case]: 86-case-gpu-utilization-drop.md，「GPU 利用率从九成掉到三成：一次跨机训练的排查复盘」的背景、症状与观测、排查顺序、根因、处置与验证、可复用清单各节
