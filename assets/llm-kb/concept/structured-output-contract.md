---
type: Concept
title: 结构化输出契约：三种约束强度与 schema 设计
description: 把字段与类型契约前移到生成阶段：JSON mode、函数调用与约束解码三种强度，以及 schema 设计、三层失败处理与版本化实践。
tags:
  - 结构化输出
  - schema
  - 约束解码
  - 可靠性
  - 失败处理
status: stable
generated:
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:49:08+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:58:29+08:00
x-wiki-brain-content-hash: sha256:8dee16fd7fb4762436d2ea2d71ce7c316b9e15f273286424e0920fc016f04555
sources:
  - id: structured-output-schema
    resource: /raw/68-app-structured-outputs.md
    title: 68-app-structured-outputs.md
---

# 结构化输出契约：三种约束强度与 schema 设计

## 现象

当模型输出要被程序消费——写数据库、调接口、驱动界面——自然语言就不够用了：需要固定字段、固定类型、可解析[^structured-output-schema]。结构化输出（structured outputs）的本质是把这层契约前移到生成阶段，而不是生成完再用正则去猜[^structured-output-schema]。

没有 schema 时，下游只能写非常脆弱的解析器：模型多说一句「好的，以下是结果」就崩，字段名换个写法就取不到值，数字被写成中文也要额外兼容[^structured-output-schema]。

## 可能原因

**契约缺位带来的典型失败形态。**

- 输出里混入寒暄与解释性文字，解析器被前后缀文本打乱[^structured-output-schema]。
- 字段名写法不一致，取值落空[^structured-output-schema]。
- 值的类型漂移（如数字被写成中文），需要额外兼容逻辑[^structured-output-schema]。
- 在 JSON mode 下仍可能出现缺字段、多字段、类型不对，因为它只保证输出是合法 JSON，不保证字段符合你的 schema[^structured-output-schema]。

**schema 设计不当反过来制造失败。**

- 把本该可选的字段设成必填，模型在缺信息时会硬编一个值[^structured-output-schema]。
- 枚举没有留「其他」出口，新值会被强行映射到最接近的旧值，产生静默错误[^structured-output-schema]。
- 嵌套过深，三层以上嵌套会显著提高出错率[^structured-output-schema]。
- 字段命名使用缩写与自造词，是错误的一大来源；字段缺少描述、未说明取值范围[^structured-output-schema]。
- 约束过紧还会牺牲内容质量，模型遇到边界情况时更容易被迫「硬填」[^structured-output-schema]。

**三种约束强度对应不同的保证层级。**

| 强度 | 保证内容 | 主要代价 |
|---|---|---|
| JSON mode | 只保证输出是合法 JSON，不保证字段符合 schema，仍可能缺字段、多字段、类型不对 | 实现最简单[^structured-output-schema] |
| 函数调用（function calling） | 模型输出带命名参数的结构化调用，参数由 schema 描述 | 适合「要执行动作」的场景，schema 通常作为工具定义的一部分传入[^structured-output-schema] |
| 语法约束解码（constrained decoding） | 解码时按文法屏蔽不合法 token，从根上保证输出符合 schema | 每 token 的合法性计算与查表开销；复杂 schema 在部分后端支持有限；约束过紧牺牲内容质量[^structured-output-schema] |

关于约束解码本身的开销细节：首 token 基本不变，只有首次使用编译文法时有一次性的开销[^structured-output-schema]。三者可以叠加，也常见混用——用约束解码保结构，用业务校验保语义[^structured-output-schema]。

**失败处理不到位的表现。**

- 解析失败后无限重试；原文建议设上限（例如两次）[^structured-output-schema]。
- 回灌整段堆栈，通常会干扰模型，反而降低第二次成功率；有效做法是只指出哪个字段、错在哪[^structured-output-schema]。
- 失败后直接给用户抛错误页，而不是返回部分结果并标记缺失字段，或退回人工处理[^structured-output-schema]。

## 排查入口

**先定位是哪一层没兜住。**失败处理应有三层防线：第一层，解析失败立即重试一次，并把具体错误信息回灌给模型（「字段 due_date 不是合法日期格式」比「重试」有用得多）；第二层，字段级校验：类型、范围、枚举、跨字段一致性（起始日期不晚于结束日期）；第三层，仍失败则降级：返回部分结果并标记缺失字段，或退回人工处理[^structured-output-schema]。

**再回到 schema 本身。**原文的建议是：如果某个字段总是抽错，先怀疑 schema 描述不清，而不是模型不行[^structured-output-schema]。相应入口见 [约束解码](../concept/constrained-decoding.md)、[函数调用与工具使用](../concept/function-calling-tool-use.md)、[结构化输出上线检查清单](../procedure/structured-output-production-checklist.md) 与资料 [68-app-structured-outputs.md](../source/structured-output-schema.md)。

**schema 设计的可检查项**（按原文整理）[^structured-output-schema]：

1. 可选字段要真的可选：能用默认值就别要求必填。
2. 枚举优于自由文本（状态、类别、单位），但要留「其他」出口。
3. 嵌套要浅；三层以上嵌套显著提高出错率，常见做法是拆成多次调用，前一次的输出作为后一次的输入。
4. 字段命名用英文加下划线风格，并配一句描述说明取值范围。
5. 版本化：加字段优先于改字段名，必要时新旧两版并存，让老数据仍可读。
6. 保留一个自由文本的备注字段，往往比把一切都结构化更实用。

**可测试性与监控。**结构固定了就能为每种输出写断言，把「模型偶尔抽风」变成可量化的失败率；把 schema 当作接口契约纳入版本管理与测试，为每个 schema 准备若干典型输入与刁钻输入（空值、超长文本、跨语言），验证解析成功率[^structured-output-schema]。线上应把重试次数与失败率作为指标监控，并把失败样本记日志，用于改 schema 或提示[^structured-output-schema]。

**模型侧的最后一条退路。**小模型在复杂 schema 上更容易失败，必要时降级为「先出自由文本，再抽取」[^structured-output-schema]。

[^structured-output-schema]: 68-app-structured-outputs.md，「结构化输出与 schema 约束」全文（含「为什么需要 schema」「三种约束强度」「schema 设计」「失败处理」「实践建议」各节）
