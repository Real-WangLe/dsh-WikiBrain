---
type: Procedure
title: 推理服务容量规划与压测检查清单
description: 从定义 SLO 与指标口径开始，按真实长度分布和开环到达分阶段压测，定位算力/带宽/KV/调度瓶颈，并配置排队上限、分级降级、双重限流与端到端超时的检查清单。
tags:
  - 容量规划
  - 压测
  - SLO
  - 推理服务
  - 过载保护
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:09:38+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:16+08:00
x-wiki-brain-content-hash: sha256:4611973ec14edf4c1ed028c1c79d5efcc38c7e8d8719486dfcb67ba41c9f37dd
sources:
  - id: infer-capacity-planning
    resource: /raw/39-infer-capacity-planning.md
    title: 39-infer-capacity-planning.md
---

# 推理服务容量规划与压测检查清单

# 适用条件

- 新建或扩容 LLM 推理服务，需要回答「一台机器能扛多少请求、延迟在什么水位、加卡能不能线性扩展」这三个问题时使用本清单[^infer-capacity-planning]。
- 更换推理引擎、更换量化方案、更换加速卡之后必须重测，不能把旧数字外推[^infer-capacity-planning]。
- 上线后仍需按本清单持续校准，容量规划不是一次性计算[^infer-capacity-planning]。
- 背景与取舍原理见 [推理服务容量规划](../concept/inference-capacity-planning.md)，原始资料摘要见 [39-infer-capacity-planning.md 资料摘要](../source/inference-capacity-planning.md)。

# 步骤

1. **先定 SLO，再找满足 SLO 的最大吞吐。** LLM 服务延迟与吞吐强耦合，同一套硬件批开大则吞吐上去、延迟下来，不存在「都要」的配置，因此规划核心不是算峰值[^infer-capacity-planning]。
2. **统一指标口径。** 首 token 延迟（TTFT）从请求发出到第一个 token 返回，包含排队、prefill、首 token 采样；每 token 输出时间（TPOT）常按「（总时长 − TTFT）÷（输出 token 数 − 1）」计算，token 间隔（ITL）是相邻两个 token 的间隔，批处理稳定时两者接近，但 ITL 的高分位更能反映卡顿[^infer-capacity-planning]。
3. **吞吐要分四种口径。** 区分输入 token/s 与输出 token/s（二者成本差一个量级），并区分峰值吞吐与「满足 SLO 的有效吞吐」，后者才是容量规划该用的数[^infer-capacity-planning]。
4. **用利特尔法则粗算并发。** 并发 ≈ 到达率 × 平均驻留时间；反过来，给定并发与平均时长即可估出可持续的请求速率[^infer-capacity-planning]。
5. **所有指标报分位数。** 至少报 P50/P90/P99，均值会掩盖尾延迟；同时写清模型、量化、并行度、批上限、缓存命中率、输入输出长度分布、是否流式，口径不同数字不可比[^infer-capacity-planning]。
6. **用真实的长度分布构造压测集。** 固定 512 输入、512 输出测出来的数字没有意义；真实流量输入长度常呈双峰（短问答 + 长文档），输出长度重尾[^infer-capacity-planning]。
7. **用开环到达加压。** 闭环压测（固定并发、上一个完成再发下一个）会掩盖排队、测不出过载点；要用泊松或恒定速率到达，逐步加压到延迟拐点[^infer-capacity-planning]。
8. **分三阶段压测。** 先固定并发扫延迟曲线找出 SLO 边界；再用固定到达率测可持续请求速率；最后做过载测试，看系统在一点五倍、两倍负载下是延迟线性上升还是雪崩[^infer-capacity-planning]。
9. **按固定顺序定位瓶颈。** 先看队列长度与 KV 块使用率，再看计算利用率与带宽，最后拆解单步耗时[^infer-capacity-planning]。
10. **判定算力受限。** 出现在 prefill 阶段与大 batch 的矩阵乘，表现是计算单元利用率接近峰值，加 batch 吞吐还涨但延迟也涨[^infer-capacity-planning]。
11. **判定显存带宽受限。** 出现在小 batch 的 decode，每生成一个 token 要把参与计算的全部权重读一遍；理论上限可粗估为「每秒 token 数 ≈ 显存带宽 ÷ 每 token 需读取的字节数」[^infer-capacity-planning]。
12. **判定 KV 容量受限。** 表现是 KV 块使用率接近满格、排队变长、频繁抢占（重算或换出）、吞吐骤降；具体容量测算见 [KV 缓存容量规划](../procedure/kv-cache-capacity-planning.md)[^infer-capacity-planning]。
13. **判定调度与通信受限。** 张量并行的 all-reduce、专家并行的 all-to-all、CPU 侧分词与调度开销、网关序列化都会造成计算单元有空洞、利用率上不去，而单步计算本身并不慢[^infer-capacity-planning]。
14. **配置排队上限与准入控制。** 队列无上限等于延迟无上限，超出上限就快速失败或降级，而不是让所有请求一起变慢[^infer-capacity-planning]。
15. **配置分级降级。** 手段包括缩短输出长度上限、关闭投机解码与结构化约束、降低检索条数、切到小模型或直接返回缓存答案；降级必须有明确的触发阈值与恢复条件[^infer-capacity-planning]。
16. **限流按租户与按 token 双重计。** 只按请求数限流对长输出无效，按 token 预算更贴近真实成本[^infer-capacity-planning]。
17. **超时做成端到端。** 客户端断开后服务端要真正取消请求并释放 KV，否则「幽灵请求」会持续占显存，移动端弱网场景尤其重要[^infer-capacity-planning]。
18. **把冷启动计入扩容决策。** 模型加载与预热时间为几十秒到几分钟，扩容必须提前触发，不能等延迟已经恶化[^infer-capacity-planning]。
19. **保证可复现。** 固定 prompt 集与采样参数并记录版本，换引擎、换量化、换卡之后重测[^infer-capacity-planning]。
20. **上线后持续监控。** 持续观察 TTFT 与 TPOT 分位、队列长度、KV 使用率、错误率[^infer-capacity-planning]。

# 注意

- **不要用单请求延迟乘以并发数外推吞吐**，二者不是线性关系[^infer-capacity-planning]。
- **不要把厂商基准测试当容量上限**，口径不同数字不可比[^infer-capacity-planning]。
- **不要忽略输入长度对 prefill 的影响**：长上下文请求的首 token 延迟可能是短请求的几十倍，必须单独设配额[^infer-capacity-planning]。
- **不要只压测不监控**：容量规划是持续校准，不是一次性计算[^infer-capacity-planning]。
- 批处理策略会直接改变延迟—吞吐曲线，相关机制见 [连续批处理](../concept/continuous-batching.md)；引擎与量化组合的取舍见 [推理引擎选型](../procedure/serving-engine-selection.md)。
- 压测设计上的系统性偏差另见 [推理服务压测常见误区](../concept/serving-benchmark-pitfalls.md)。

[^infer-capacity-planning]: 39-infer-capacity-planning.md，《容量规划：吞吐、延迟与 SLA》，含「指标口径」「瓶颈定位」「压测方法」「过载保护」「常见误区」各节。
