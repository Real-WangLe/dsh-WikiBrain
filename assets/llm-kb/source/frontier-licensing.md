---
type: Source
title: 模型许可与开源定义（资料摘要）
description: 一份讲「开源模型」三种含义、开放权重与开源的区别、常见许可限制条款、训练数据与输出权利，以及企业合规检查清单的资料。
tags:
  - 模型许可
  - 开源定义
  - 开放权重
  - 合规
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:14:51+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:21+08:00
x-wiki-brain-content-hash: sha256:755166296c371e3363062b5f86cf75d5387356037c10d86bc0e6d7097dfa608b
sources:
  - id: frontier-licensing
    resource: /raw/76-frontier-licensing.md
    title: 76-frontier-licensing.md
---

# 模型许可与开源定义（资料摘要）

# 资料信息

- 资料标题：模型许可与开源定义：权重、数据与商用限制[^frontier-licensing]
- 原始文件：`/raw/76-frontier-licensing.md`[^frontier-licensing]
- 版本、作者、生效日期：原文未给出[^frontier-licensing]
- 资料性质：面向选型与合规判断的概念梳理，非法律意见文本[^frontier-licensing]

# 覆盖范围

## 讲了什么

- 区分「开源模型」一词在实际使用中指向的三种不同对象：真正的开源、开放权重、仅开放推理服务；并指出把「开放权重但限制商用」的模型直接装进产品是常见的踩坑方式[^frontier-licensing]
- 引述开放源代码促进会（Open Source Initiative, OSI）的开源 AI 定义要求：可自由使用、研究、修改、共享，并提供「首选修改形式」——对模型而言通常包括权重、推理代码，以及足以让他人重建或实质性修改系统的数据信息[^frontier-licensing]
- 归纳常见许可限制条款：商用门槛、署名与命名、竞品限制、传播相同许可、可接受使用政策、终止与变更[^frontier-licensing]
- 区分训练数据许可与输出权利两个问题，并讨论「模型输出是否受版权保护」的模糊地带[^frontier-licensing]
- 给出企业合规检查清单的七个维度，以及把许可审查前置到选型阶段的实践建议[^frontier-licensing]

## 没讲什么

- 未给出任何具体阈值数字：商用门槛只描述为「设一个月活用户数阈值」，具体数值原文未给出[^frontier-licensing]
- 未逐条列出任何具体许可协议的完整条款文本，只做类型对比（Apache 2.0、MIT、负责任 AI 许可、各家自研社区许可）[^frontier-licensing]
- 未涉及具体司法辖区的法条编号与判例，仅说明「多数司法辖区倾向认为纯机器生成内容难以获得版权」[^frontier-licensing]
- 未给出合规审查的责任人、时限或模板表单[^frontier-licensing]

## 相关页面

- 概念页：[模型许可与开源定义](../concept/model-licensing-and-open-source-definition.md)
- 流程页：[模型许可合规检查清单](../procedure/model-license-compliance-checklist.md)

[^frontier-licensing]: 76-frontier-licensing.md（模型许可与开源定义：权重、数据与商用限制）全文
