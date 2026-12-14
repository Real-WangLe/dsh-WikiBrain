---
type: Concept
title: 约束解码（Constrained Decoding）
description: 在每步采样前按当前语法状态生成 token 掩码、把非法 token 分数置为负无穷，从生成过程保证结构化输出可解析；覆盖 FSM/PDA、tokenizer 边界、工具调用与代价。
tags:
  - 结构化输出
  - 约束解码
  - JSON Schema
  - 工具调用
  - 推理工程
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:06:15+08:00
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:49:08+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:55:26+08:00
x-wiki-brain-content-hash: sha256:c9b761409004b9283777db4c1b4cd081c95e6a4f189f8e0134cbffa685bc6a23
sources:
  - id: structured-output-schema
    resource: /raw/68-app-structured-outputs.md
    title: 68-app-structured-outputs.md
  - id: structured-output
    resource: /raw/37-infer-structured-output.md
    title: 37-infer-structured-output.md
---

# 约束解码（Constrained Decoding）

## 现象

在提示词里写「请输出 JSON」的可靠率远远不够。约束解码换了个思路：在每一步采样前，把不可能构成合法输出的 token 直接屏蔽掉，从生成过程上保证结果可解析[^structured-output]。

具体做法是把目标格式表示成语法：JSON Schema 先编译成文法，无递归的部分可写成正则或上下文无关文法（context-free grammar, CFG），再进一步转成有限状态机（finite state machine, FSM）；含递归引用（`$ref` 自引用）的部分转不成 FSM——递归结构的合法性取决于嵌套深度，只有有限状态不够，得用带栈的下推自动机（pushdown automaton, PDA）[^structured-output]。

解码时维护一个「当前语法状态」，每步算出词表中哪些 token 能让状态继续合法推进，得到一张 0/1 mask，把非法 token 的分数置为负无穷，再做常规采样[^structured-output]。

关键工程点是把「字符级语法」映射到「token 级转移」。一个 token 可能对应多个字符，跨过多个语法节点；也可能一个汉字被拆成多个字节级 token。所以实现上通常预先把解析状态与词表做笛卡尔积，编译成 token 级转移索引，运行时只查表，而不是每步遍历几万个 token 跑一遍正则；这类预编译是不同实现性能差距的主要来源[^structured-output]。

从约束强度看，业界通常把结构化输出分三档，约束解码是最强的一档[^structured-output-schema]：JSON mode 只保证输出是合法 JSON，不保证字段符合你的 schema，仍可能缺字段、多字段、类型不对；函数调用（function calling）让模型输出一个带命名参数的结构化调用，参数由 schema 描述，适合「要执行动作」的场景；语法约束解码在解码时按文法屏蔽不合法 token，从根上保证输出符合 schema，可靠性最高[^structured-output-schema]。三者可以叠加，也常见混用：用约束解码保结构，用业务校验保语义[^structured-output-schema]。约束解码要兑现的正是 [结构化输出契约](../concept/structured-output-contract.md) 里那份可被程序消费的字段与类型约定。

## 可能原因

这里的「原因」指约束解码失效或卡死的常见成因，集中在 tokenizer 边界上，四类问题最常见[^structured-output]：

1. **token 跨结构字符**：词表里存在诸如冒号加引号、逗号加换行、右括号加右花括号这类复合 token，判断合法性必须按「token 展开后的字符串」而非单个字符[^structured-output]。
2. **多字节编码**：UTF-8 下一个汉字占三字节，字节级词表可能把它拆成一到三个 token。约束作用在字节层还是字符层，会直接决定中文内容能否正常生成——按字符层约束而词表按字节切分，很容易出现「合法但无法生成」的死锁[^structured-output]。参见 [字节级 BPE](../concept/byte-level-bpe.md)。
3. **特殊 token**：结束符、填充符、角色标记必须显式处理；忘了允许结束符，模型会一直生成到长度上限；放开了不该出现的控制 token，输出会混入控制符[^structured-output]。参见 [特殊 token 与 padding](../concept/special-tokens-and-padding.md)。
4. **空白与转义**：JSON 允许任意空白、字符串内允许转义序列，规则写不全就会出现「合法但空格奇怪」或者直接卡住[^structured-output]。

另外两类属于认知与实现层面的原因：

- **误以为「约束了就不会错」**：格式正确与内容正确是两件事，前者可以证明，后者不能[^structured-output]。
- **误以为「所有引擎都支持任意 schema」**：不同实现对递归引用、联合类型、正则后行断言的支持差异很大，上线前要用真实 schema 跑一遍[^structured-output]。

还有一个隐性风险：约束解码可能让模型在无法满足时「编造」一个合法但错误的值，比自由生成时报错更难发现，因为它看起来完全合规[^structured-output]。

schema 本身过紧也会放大这类风险：schema 越严格，模型可表达的余地越小，遇到边界情况时更容易被迫「硬填」，因此保留一个自由文本的备注字段往往比把一切都结构化更实用[^structured-output-schema]。

## 排查入口

**工具调用与函数签名。** 工具调用本质是「受 schema 约束的 JSON 生成」：函数名是枚举，参数对象有类型、必填项与嵌套结构，数组元素有元素类型。约束解码能保证参数可被解析、类型正确、枚举值合法，但保证不了语义正确——城市名填了一个不存在的值，schema 一样通过[^structured-output]。所以生产上通常是三层：约束生成（保证格式）、服务端 schema 校验（保证结构）、业务校验与失败重试（保证语义）；把重试做成「带上错误信息重新生成」，比指望模型一次蒙对更可靠[^structured-output]。并行工具调用要约束成数组，注意数组长度上限与元素之间的分隔；流式场景下，工具调用参数通常要攒够一个完整对象再解析，不能边生成边执行[^structured-output]。

**代价与缓解。** 代价有三块[^structured-output]：

- 计算上，每步的 mask 生成与分数处理有开销，词表大、schema 复杂时明显，需要预编译与缓存。
- 质量上，约束会裁掉模型「本来想说的」路径，复杂 schema 下输出会变得生硬、字段填得勉强，甚至为了满足格式而牺牲内容正确性。
- 延迟上，首 token 时间基本不变——文法只在首次使用时编译一次，属一次性开销；每 token 要多做一次合法性查表，单步略慢，长输出时累计可观。

缓解手段：schema 尽量宽松（可选字段、允许空值、少用深层嵌套）；只约束关键字段，自由文本部分放开；对超长结构化输出分段生成；先让模型用自然语言推理，再输出结构；必要时用「先生成后修复」替代严格约束[^structured-output]。

**schema 设计。** 可选字段要真的可选，能用默认值就别要求必填，否则模型会在缺信息时硬编一个；枚举优于自由文本（状态、类别、单位），但要留「其他」出口，否则新值会被强行映射到最接近的旧值，产生静默错误；嵌套要浅，三层以上嵌套会显著提高出错率，常见做法是拆成多次调用，前一次的输出作为后一次的输入；字段命名用英文加下划线风格并配一句描述说明取值范围，缩写与自造词是错误的一大来源；schema 要版本化，加字段优先于改字段名，必要时新旧两版并存，让老数据仍可读[^structured-output-schema]。schema 还应作为接口契约纳入版本管理与测试：为每个 schema 准备若干典型输入与刁钻输入（空值、超长文本、跨语言），验证解析成功率；小模型在复杂 schema 上更容易失败，必要时降级为「先出自由文本，再抽取」；某个字段总是抽错时，先怀疑 schema 描述不清，而不是模型不行[^structured-output-schema]。

**失败处理。** 三层防线：第一层，解析失败立即重试一次，并把具体错误信息回灌给模型（「字段 due_date 不是合法日期格式」比「重试」有用得多）；第二层，字段级校验——类型、范围、枚举、跨字段一致性（起始日期不晚于结束日期）；第三层，仍失败则降级，返回部分结果并标记缺失字段，或退回人工处理，而不是抛错误页[^structured-output-schema]。不要无限重试，要设上限（例如两次），把失败样本记日志用于改 schema 或提示，重试次数与失败率应作为线上指标监控；回灌的错误信息要精简，只指出哪个字段、错在哪，把整段堆栈塞回去通常会干扰模型，反而降低第二次成功率[^structured-output-schema]。

**上线前检查。** 按 [结构化输出上线检查清单](../procedure/structured-output-production-checklist.md) 逐项核对 schema 支持度、tokenizer 边界与重试策略；原始资料的完整摘要见 [结构化输出与约束解码（资料）](../source/structured-output-constrained-decoding.md)。

[^structured-output]: 37-infer-structured-output.md，《结构化输出与约束解码》全文（基本原理、tokenizer 边界问题、工具调用与函数签名、代价与缓解、常见误区各节）。
[^structured-output-schema]: 68-app-structured-outputs.md，《结构化输出与 schema 约束》全文（为什么需要 schema、三种约束强度、schema 设计、失败处理、实践建议各节）。
