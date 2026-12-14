---
type: Source
title: 结构化输出与 schema 约束：三种强度与失败处理（资料摘要）
description: 一份讲结构化输出如何把字段、类型与可解析性前移到生成阶段的资料：JSON mode、函数调用与约束解码三种强度，schema 设计规则、三层失败处理与版本化测试实践。
tags:
  - 结构化输出
  - schema
  - 约束解码
  - 函数调用
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:49:08+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:01:05+08:00
x-wiki-brain-content-hash: sha256:2e6ec6c9a7ca427985dd6739a9fbd1e37579d192aa05e8b57ea086eb6de91fed
sources:
  - id: structured-output-schema
    resource: /raw/68-app-structured-outputs.md
    title: 68-app-structured-outputs.md
---

# 结构化输出与 schema 约束：三种强度与失败处理（资料摘要）

# 资料信息

- 资料名称：68-app-structured-outputs.md，标题为「结构化输出与 schema 约束」[^structured-output-schema]
- 版本、作者、生效日期：原文未给出[^structured-output-schema]
- 资料定位：面向「模型输出要被程序消费」的场景（写数据库、调接口、驱动界面），主张把字段、类型与可解析性做成契约前移到生成阶段，而不是生成完再用正则去猜[^structured-output-schema]

# 覆盖范围

本资料讲了以下内容：

1. **为什么需要 schema**：无 schema 时下游要写非常脆弱的解析器——模型多说一句「好的，以下是结果」就崩，字段名换写法就取不到值，数字写成中文还要额外兼容；有 schema 后解析失败率大幅下降，字段缺失与类型错误能在边界处被尽早发现，schema 本身也是给模型的规格说明，等于一次免费的提示工程；结构固定后还能为每种输出写断言，把「模型偶尔抽风」变成可量化的失败率[^structured-output-schema]。代价是 schema 越严格、模型可表达的余地越小，边界情况更容易被迫「硬填」，因此保留一个自由文本的备注字段往往比把一切结构化更实用[^structured-output-schema]。三种约束强度的取舍见[约束解码](../concept/constrained-decoding.md)，契约视角的整体讨论见[结构化输出契约](../concept/structured-output-contract.md)。
2. **三种约束强度**：JSON mode 只保证是合法 JSON，不保证字段符合 schema；函数调用输出带命名参数的结构化调用，参数由 schema 描述，适合「要执行动作」的场景（见[函数调用与工具使用](../concept/function-calling-tool-use.md)）；语法约束解码在解码时按文法屏蔽不合法 token，从根上保证符合 schema，可靠性最高，代价主要是每 token 的合法性计算与查表开销——首 token 基本不变，只有首次使用编译文法时有一次性开销，复杂 schema 在部分后端支持有限，约束过紧还会牺牲内容质量。三者可叠加、也常见混用：用约束解码保结构，用业务校验保语义[^structured-output-schema]。
3. **schema 设计规则**：可选字段要真的可选，能用默认值就别要求必填，否则模型缺信息时会硬编一个；枚举优于自由文本（状态、类别、单位），但要留「其他」出口，否则新值会被强行映射到最接近的旧值而产生静默错误；嵌套要浅，三层以上嵌套会显著提高出错率，常见做法是拆成多次调用，前一次输出作为后一次输入；字段命名用英文加下划线风格并配一句描述说明取值范围，缩写与自造词是错误的一大来源；版本化上加字段优先于改字段名，必要时新旧两版并存，让老数据仍可读[^structured-output-schema]。
4. **失败处理（三层防线）**：第一层解析失败立即重试一次，并把具体错误信息回灌给模型（「字段 due_date 不是合法日期格式」比「重试」有用得多）；第二层字段级校验，覆盖类型、范围、枚举与跨字段一致性（起始日期不晚于结束日期）；第三层仍失败则降级——返回部分结果并标记缺失字段，或退回人工处理，而不是给用户抛错误页。不要无限重试，设上限（例如两次），把失败样本记日志用于改 schema 或提示，重试次数与失败率应作为线上指标监控；回灌信息要精简，只指出哪个字段、错在哪，塞整段堆栈通常会干扰模型、反而降低第二次成功率[^structured-output-schema]。落地检查项见[结构化输出上线检查清单](../procedure/structured-output-production-checklist.md)。
5. **实践建议**：把 schema 当作接口契约纳入版本管理与测试，为每个 schema 准备若干典型输入与刁钻输入（空值、超长文本、跨语言），验证解析成功率；小模型在复杂 schema 上更容易失败，必要时降级为「先出自由文本，再抽取」；反过来，某个字段总是抽错时先怀疑 schema 描述不清，而不是模型不行[^structured-output-schema]。

本资料**没有**给出：各方案的具体实现代码、具体后端的支持矩阵、任何失败率或性能的实测数值（除「例如两次」这类示例性上限外，阈值类数值原文未给出），也未给出延伸阅读中四篇文献的内容摘要——延伸阅读仅列出 Structured Outputs (OpenAI)、Function calling (OpenAI)、Efficient Guided Generation for Large Language Models、Grammar-Constrained Decoding for Structured NLP Tasks without Finetuning 四个条目名称[^structured-output-schema]。

[^structured-output-schema]: 68-app-structured-outputs.md（《结构化输出与 schema 约束》）全文
