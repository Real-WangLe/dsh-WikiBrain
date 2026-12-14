---
type: Concept
title: 引用锚点与可追溯性
description: 每个片段携带文档 ID、标题路径、页码或段落号等可回溯锚点，生成时要求按锚点引用、后处理校验锚点真实存在，并让模型给出「哪一段支持了哪个结论」的对应关系，以便区分证据错还是推理错。
tags:
  - 上下文工程
  - RAG
  - 引用
  - 可追溯性
  - 证据
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:54:44+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:55:23+08:00
x-wiki-brain-content-hash: sha256:b6def356b7ab079bc0a35d7e441b8337f3a40e8647a6eb31a63e6aabf3bd77ce
sources:
  - id: rag-context-eng
    resource: /raw/65-rag-context-engineering.md
    title: 65-rag-context-engineering.md
---

# 引用锚点与可追溯性

## 现象

答案里出现「根据资料所述」「相关文档提到」这类说法，却指不出是哪一份文档、哪一段——这等于没有引用[^rag-context-eng]。读者无法核查，出错时也无法判断问题出在检索到的证据本身，还是模型基于证据的推理[^rag-context-eng]。

另一种常见表现是引用看似存在但无法回溯：编号对不上、页码缺失、标题路径不完整，后处理阶段一校验就露馅[^rag-context-eng]。

## 可能原因

- 片段在切分与入库时没有携带可回溯的锚点。原文要求每个片段都应携带文档 ID、标题路径、页码或段落号[^rag-context-eng]。
- 生成阶段没有要求模型按锚点引用，模型只能给出模糊的泛指[^rag-context-eng]。
- 缺少后处理校验环节，没有检查锚点是否真实存在[^rag-context-eng]。
- 证据段落在提示里没有稳定标识。给每段证据加编号与来源标签，并要求「回答后标注引用了哪几段」，既改善定位也让引用可核查，编号本身还给模型一个稳定的指代对象[^rag-context-eng]。
- 多段证据与结论之间没有建立对应关系，答案错了只能整体重来[^rag-context-eng]。

## 排查入口

1. **查锚点是否随片段落库**：确认每个片段都带文档 ID、标题路径、页码或段落号[^rag-context-eng]。
2. **查提示是否要求按锚点引用**：生成时明确要求模型按锚点引用，而不是笼统致谢资料[^rag-context-eng]。
3. **查后处理是否校验锚点**：对模型给出的锚点逐一校验是否真实存在，不存在的引用视为无效[^rag-context-eng]。
4. **查证据与结论的对应关系**：对多段证据，要求模型给出「哪一段支持了哪个结论」的对应关系；这样即使答案错了，也能快速定位是证据错还是推理错[^rag-context-eng]。
5. **查证据编号与来源标签**：证据是否带编号与来源标签，直接决定引用能否被核查[^rag-context-eng]。

相关页面：证据在组装阶段如何排序与标注，见[上下文工程的预算与顺序](../concept/context-engineering-budget-and-order.md)；多段证据互相矛盾时的处理方式，见[证据冲突处理](../concept/evidence-conflict-handling.md)；锚点产生于切分与入库环节，整体链路见[RAG 流水线与各阶段](../concept/rag-pipeline-and-stages.md)；本页结论出自[上下文工程：预算、顺序与压缩（资料）](../source/rag-context-engineering.md)。

[^rag-context-eng]: 上下文工程：预算、顺序与压缩，「引用与可追溯」「位置效应」两节
