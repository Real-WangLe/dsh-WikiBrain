---
type: Procedure
title: 业务侧自建长上下文评测检查清单
description: 通用基准无法判断能否处理自家合同、代码库或会议记录，需按真实长度分布设计单点抽取/跨段整合/拒答三类题、控制关键段落位置、记录 token 用量与延迟。
tags:
  - 长上下文
  - 评测
  - 基准测试
  - 检查清单
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:23:06+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:24+08:00
x-wiki-brain-content-hash: sha256:20294d53f40e5b2a72553f683faedd663f6f8148bd3482c1ce724bd9bca51e93
sources:
  - id: eval-long-context
    resource: /raw/46-eval-long-context.md
    title: 46-eval-long-context.md
---

# 业务侧自建长上下文评测检查清单

# 适用条件

- 需要判断某个模型「能不能处理我们的合同、代码库或会议记录」时使用；通用基准给不出这个答案[^eval-long-context]。
- 厂商以「支持 128K 或更长」作为卖点时，需要把「能装进去」与「能用好」分开验证[^eval-long-context]。
- 已有 NIAH 单针分数、但不确定下游任务表现时使用：NIAH 应作为下限检查，而不是能力结论[^eval-long-context]。

相关背景页面：[大海捞针（NIAH）](../concept/niah-needle-in-a-haystack.md)、[RULER 长上下文基准](../concept/ruler-long-context-benchmark.md)、[Lost in the Middle（中段信息丢失）](../concept/lost-in-the-middle.md)、[有效上下文长度](../concept/effective-context-length.md)；资料出处见[长上下文评测：NIAH、RULER 与真实任务](../source/eval-long-context.md)。

# 步骤

1. 从真实文档取长度分布，记录中位数与高分位；按真实长度而不是最大长度设计用例[^eval-long-context]。
2. 设计三类题：单点抽取（答案在文中某处）、跨段整合（需要合并多处信息）、拒答（答案不在文中，应明确说不知道）[^eval-long-context]。
3. 控制位置：同一问题分别把关键段落放在前、中、后三段，观察分数差异[^eval-long-context]。
4. 代码库任务单独设计两类检查：跨文件调用链定位，以及修改后是否破坏其它文件[^eval-long-context]。
5. 加入干扰项与冲突项，测「判断哪几句话相关、彼此矛盾时采信哪一条」的能力，而不是只测「找到那句话」[^eval-long-context]。
6. 记录 token 用量与延迟，因为长上下文的成本随长度增长[^eval-long-context]。
7. 用合成任务定位机制瓶颈、用真实任务估计落地表现：RULER 一类基准把评测拆成单针与多针检索、多跳追踪、聚合、长文本问答等任务族；LongBench 一类基准收集真实长文档任务（摘要、问答、代码补全），更贴近应用但更难控制变量[^eval-long-context]。
8. 结论按「在某个长度以内、在某类任务上表现如何」表述，不要笼统写「支持多长」[^eval-long-context]。

# 注意

- 不要把标称窗口当有效窗口：RULER 一类基准能暴露「有效上下文长度」远小于标称值的情况[^eval-long-context]。
- 不要只看单针分数：一个模型可以 NIAH 全绿，却在需要综合十个段落的下游任务上失败[^eval-long-context]。
- 不要用「能复述最后一句话」证明理解[^eval-long-context]。
- 不要忽略长上下文带来的首 token 延迟与成本[^eval-long-context]。
- 不要在超过训练长度后仍假设性能平滑下降[^eval-long-context]。
- 位置效应要当作设计约束：放在开头和结尾的信息更容易被利用，位于中段的信息最容易被忽略；把关键指令放在长文档中间是高风险设计[^eval-long-context]。工程应对是把关键约束前置或在结尾重述、把长输入切块并显式标注结构、对必须精确引用的信息做二次检索确认[^eval-long-context]。
- NIAH 的「深度 × 长度」热力图（横轴上下文长度、纵轴针的相对位置）能直观暴露中段空洞，但它仍然是单点检索，不能替代任务级评测[^eval-long-context]。
- 不要把「检索」当成「理解」：很多长文档任务真正的难点不在找到那句话，而在判断哪几句话相关、彼此矛盾时采信哪一条[^eval-long-context]。

[^eval-long-context]: 46-eval-long-context.md，《长上下文评测：NIAH、RULER 与真实任务》
