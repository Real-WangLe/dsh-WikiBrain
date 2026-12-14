---
type: Procedure
title: 结构化输出上线检查清单：schema、校验与引擎支持
description: 从 schema 宽松度、三层校验、流式与并行工具调用、引擎 schema 支持到回退策略的结构化输出上线检查清单。
tags:
  - 结构化输出
  - 约束解码
  - JSON Schema
  - 工具调用
  - 上线检查
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:06:15+08:00
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:49:08+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:55+08:00
x-wiki-brain-content-hash: sha256:b30e97f083c6531a17eb5eb5ea4b99107c73916016f1408ddd26b68b95dc93f1
sources:
  - id: structured-output-schema
    resource: /raw/68-app-structured-outputs.md
    title: 68-app-structured-outputs.md
  - id: structured-output
    resource: /raw/37-infer-structured-output.md
    title: 37-infer-structured-output.md
---

# 结构化输出上线检查清单：schema、校验与引擎支持

# 适用条件

- 需要模型稳定输出合法 JSON、SQL 或函数参数，并接入生产系统时使用本清单[^structured-output-schema]。
- 仅在提示词里写「请输出 JSON」不够可靠；约束解码在采样前屏蔽非法 token，从生成过程保证结果可解析[^structured-output]。
- 工具调用本质是受 schema 约束的 JSON 生成：函数名是枚举，参数对象有类型、必填项与嵌套结构[^structured-output]。

# 步骤

1. 把目标格式表示成文法：JSON Schema 先编译成文法；无递归部分可写成正则或上下文无关文法，再转成有限状态机[^structured-output]。
2. 检查 schema 是否含递归 `$ref` 自引用：递归合法性取决于嵌套深度，只有有限状态不够，需要带栈的下推自动机[^structured-output]。
3. 确认解码实现维护「当前语法状态」，每步算出词表中哪些 token 合法，得到 0/1 mask，把非法 token 分数置为负无穷后再采样[^structured-output]。
4. 确认字符级文法已预编译成 token 级转移索引，运行时只查表，而不是每步遍历词表跑正则[^structured-output]。
5. 排查 tokenizer 边界：复合 token（如冒号加引号、逗号加换行、右括号加右花括号）、多字节编码、特殊 token、空白与转义都要按 token 展开后的字符串判断[^structured-output]。
6. 中文场景确认约束层与词表切分一致：UTF-8 下一个汉字占三字节，字节级词表可能把它拆成一到三个 token，字符层约束配字节级词表容易出现「合法但无法生成」的死锁[^structured-output]。
7. 显式允许结束符，否则模型会一直生成到长度上限；同时不要放开不该出现的控制 token[^structured-output]。
8. 三层落地：约束生成保证格式；服务端 schema 校验保证结构；业务校验与失败重试保证语义[^structured-output]。
9. 字段级校验覆盖类型、范围、枚举、跨字段一致性；解析失败立即重试一次，并回灌精简错误信息（指出哪个字段、错在哪），不要塞整段堆栈[^structured-output-schema]。
10. 设重试上限（例如两次），仍失败则降级：返回部分结果并标记缺失字段，或转人工；失败样本记日志，用于改 schema 或提示[^structured-output-schema]。
11. 并行工具调用要约束成数组，并检查数组长度上限与元素之间的分隔；流式场景下参数要攒够一个完整对象再解析执行[^structured-output]。
12. 上线前用真实 schema 在目标引擎上跑一遍：不同实现对递归引用、联合类型、正则后行断言的支持差异很大[^structured-output]。
13. 准备回退策略：schema 尽量宽松（可选字段真可选、枚举留「其他」出口、嵌套不超过三层、字段名用英文加下划线并配描述）；只约束关键字段；超长输出分段生成；先自由文本后抽取；必要时用「先生成后修复」[^structured-output-schema][^structured-output]。
14. 把 schema 当接口契约纳入版本管理与测试：覆盖空值、超长文本、跨语言等输入，验证解析成功率，并监控重试次数与失败率[^structured-output-schema]。

# 注意

- 代价有三块：计算上每步 mask 与分数处理有开销；质量上约束过紧会让输出生硬、字段硬填；延迟上首 token 基本不变（文法首次使用编译一次），但每 token 多一次查表，长输出累计可观[^structured-output]。
- 格式正确不等于内容正确：约束能保证参数可解析、类型正确、枚举合法，保证不了语义正确[^structured-output]。
- 不要假定所有引擎都支持任意 schema，必须按步骤 12 用真实 schema 实测[^structured-output]。
- 隐性风险：模型在无法满足时可能编造一个合法但错误的值，比自由生成时报错更难发现[^structured-output]。
- 机制与实现细节见 [约束解码](../concept/constrained-decoding.md)，契约与边界见 [结构化输出契约](../concept/structured-output-contract.md)。

[^structured-output]: 37-infer-structured-output.md《结构化输出与约束解码》——基本原理、tokenizer 边界、工具调用、代价与误区各节。
[^structured-output-schema]: 68-app-structured-outputs.md《结构化输出与 schema 约束》——schema 设计、三种约束强度、失败处理与实践建议各节。
