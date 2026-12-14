---
type: Source
title: 结构化输出与约束解码（资料摘要）
description: 一份讲约束解码如何用语法状态与 token 掩码保证 JSON/SQL/函数参数可解析的资料，覆盖文法编译、tokenizer 边界、工具调用三层校验、代价与常见误区。
tags:
  - 结构化输出
  - 约束解码
  - 工具调用
  - JSON Schema
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:06:15+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:01:04+08:00
x-wiki-brain-content-hash: sha256:7d302eddd6db4ce5bade97538d4be73f1153290b7b043c6b1030620f15d5e4b4
sources:
  - id: structured-output
    resource: /raw/37-infer-structured-output.md
    title: 37-infer-structured-output.md
---

# 结构化输出与约束解码（资料摘要）

# 资料信息

- 标题：结构化输出与约束解码
- 原始文件：`/raw/37-infer-structured-output.md`
- 版本、作者、生效日期：原文未给出
- 文末列有延伸阅读书目（Efficient Guided Generation for Large Language Models、XGrammar、SGLang、llama.cpp 的 GBNF 文法文档、JSON Schema 官方规范），原文未给出这些文献的版本或链接[^structured-output]

# 覆盖范围

这份资料讨论的是「让模型稳定输出合法 JSON、SQL 或函数参数」这一工程问题，核心主张是：在提示词里写「请输出 JSON」的可靠率远远不够，约束解码（constrained decoding）改为在每一步采样前把不可能构成合法输出的 token 直接屏蔽掉，从生成过程上保证结果可解析[^structured-output]。

它讲了这些内容：

- **基本原理**：把目标格式表示成语法——JSON Schema 先编译成文法，无递归的部分可写成正则或上下文无关文法（CFG），再转成有限状态机（FSM）；含递归引用（`$ref` 自引用）的部分转不成 FSM，因为合法性取决于嵌套深度，需要带栈的下推自动机（PDA）。解码时维护「当前语法状态」，每步算出词表中哪些 token 能让状态继续合法推进，得到 0/1 mask，把非法 token 的分数置为负无穷后再常规采样[^structured-output]。
- **字符级到 token 级的映射**：一个 token 可能对应多个字符、跨过多个语法节点，也可能一个汉字被拆成多个字节级 token；实现上通常预先把解析状态与词表做笛卡尔积，编译成 token 级转移索引，运行时只查表。原文指出这类预编译是不同实现性能差距的主要来源[^structured-output]。
- **tokenizer 边界问题**（原文称最容易踩坑）：一是 token 跨结构字符（如冒号加引号、逗号加换行、右括号加右花括号），合法性必须按 token 展开后的字符串判断；二是多字节编码，UTF-8 下一个汉字占三字节，按字符层约束而词表按字节切分容易出现「合法但无法生成」的死锁；三是特殊 token，结束符、填充符、角色标记必须显式处理，忘了允许结束符会一直生成到长度上限；四是空白与转义，JSON 允许任意空白、字符串内允许转义序列[^structured-output]。
- **工具调用与函数签名**：工具调用本质是「受 schema 约束的 JSON 生成」，约束解码能保证参数可解析、类型正确、枚举值合法，但保证不了语义正确。生产上通常是三层：约束生成（保证格式）、服务端 schema 校验（保证结构）、业务校验与失败重试（保证语义），重试要「带上错误信息重新生成」。并行工具调用要约束成数组并注意长度上限与元素分隔；流式场景下参数通常要攒够一个完整对象再解析，不能边生成边执行[^structured-output]。
- **代价与缓解**：计算上每步 mask 生成与分数处理有开销，词表大、schema 复杂时明显，需要预编译与缓存；质量上约束会裁掉模型「本来想说的」路径，复杂 schema 下输出生硬、字段勉强；延迟上首 token 时间基本不变（文法只在首次使用时编译一次），每 token 多一次合法性查表，长输出时累计可观。缓解手段包括 schema 尽量宽松、只约束关键字段、超长输出分段生成、先自然语言推理再输出结构、必要时用「先生成后修复」替代严格约束[^structured-output]。
- **常见误区**：以为「约束了就不会错」（格式正确与内容正确是两件事）；以为「所有引擎都支持任意 schema」（不同实现对递归引用、联合类型、正则后行断言的支持差异很大，上线前要用真实 schema 跑一遍）；以及约束解码可能让模型在无法满足时「编造」一个合法但错误的值，比自由生成时报错更难发现[^structured-output]。

它没有讲：具体某个推理引擎的配置参数、安装步骤与版本兼容矩阵；mask 生成的具体算法实现与复杂度分析；各格式（SQL、YAML 等）的文法写法细节；性能基准数据与量化对比。原文未给出这些内容[^structured-output]。

相关页面：约束解码的原理与失效模式见 [约束解码](../concept/constrained-decoding.md)；把本文结论落到上线流程见 [结构化输出上线检查清单](../procedure/structured-output-production-checklist.md)。

[^structured-output]: 37-infer-structured-output.md（结构化输出与约束解码）
