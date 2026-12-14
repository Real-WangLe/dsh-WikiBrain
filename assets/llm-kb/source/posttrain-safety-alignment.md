---
type: Source
title: 安全对齐：红队、拒答边界与过度拒答（资料摘要）
description: 一份讲安全对齐三部分工作（红队、边界数据、评测量化）以及过度拒答、越狱与提示注入多层防御和实践建议的资料摘要。
tags:
  - 安全对齐
  - 红队
  - 过度拒答
  - 越狱
  - 提示注入
  - 资料摘要
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:47:43+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T14:00:48+08:00
x-wiki-brain-content-hash: sha256:05604e7982706be10610e32326314dd22b08ede63eb8d3b512bfe33617a4f3dd
sources:
  - id: posttrain-safety-alignment
    resource: /raw/30-posttrain-safety-alignment.md
    title: 30-posttrain-safety-alignment.md
---

# 安全对齐：红队、拒答边界与过度拒答（资料摘要）

# 资料信息

- 原始文件：`/raw/30-posttrain-safety-alignment.md`，标题《安全对齐：红队、拒答边界与过度拒答》[^posttrain-safety-alignment]
- 版本、作者、生效日期：原文未给出[^posttrain-safety-alignment]
- 性质：概念性综述，属后训练（post-training）系列的第 30 篇，正文以方法论与实践建议为主，不含具体实验数据[^posttrain-safety-alignment]

# 覆盖范围

**讲了什么**

- 安全对齐的目标与三部分工作：找出失败模式（红队）、构造边界数据（拒答示范与安全偏好数据）、用评测量化「该拒的拒了、不该拒的没拒」；三者缺一，安全对齐就会退化成拍脑袋调提示词[^posttrain-safety-alignment]。展开见 [安全对齐](../concept/safety-alignment.md)。
- 安全数据的四类来源：红队样本（覆盖违法、暴力、自伤、隐私、欺诈、越权等类别，模型红队可扩量但需人工复核有效性）、边界案例（委婉说法、学术包装、虚构场景、多语言、编码混淆）、拒答示范（说明不能做的原因并给出可行替代方向）、安全偏好数据（同一敏感请求的「更安全对比更不安全」成对比较，用于偏好优化）[^posttrain-safety-alignment]。
- 过度拒答（over-refusal）的成因与缓解思路：模型把「提及敏感词」误判为「有害意图」，损害是隐性的——用户不再信任模型，转而去更不可控的地方找答案；缓解手段包括加入「含敏感词但正当」的正样本、按意图而非词汇判定、分层响应、用专门的误拒评测集持续测量[^posttrain-safety-alignment]。展开见 [过度拒答](../concept/over-refusal.md)。
- 越狱与提示注入的区别与五层防御：越狱是用户用角色扮演、编码、分步诱导绕过安全策略；提示注入是把指令藏在模型会读取的内容里（网页、文档、工具返回）劫持行为。防御分数据层、系统层、工具层、输出层、监控层，原文强调「没有哪一层能单独解决问题，安全是纵深防御而不是单点开关」[^posttrain-safety-alignment]。展开见 [越狱与提示注入](../concept/jailbreak-and-prompt-injection.md)。
- 评测口径：拒答率（该拒的集合上越高越好）与误拒率（正常集合上越低越好）必须成对报告，只看一边会诱导模型越训越保守或越训越松；同一意图换语言、换措辞后结论是否稳定，应作为固定回归项而不是每次重新设计[^posttrain-safety-alignment]。展开见 [拒答率与误拒率评测](../concept/safety-evaluation-refusal-rates.md)。
- 实践建议：先定义危害分类方法与每个类别的处置策略，再谈数据；红队应持续进行而非一次性项目（模型版本更新、工具接入、上下文变长都会带来新的攻击面）；安全策略要写进产品流程，明确哪些请求转人工、哪些操作需确认[^posttrain-safety-alignment]。落地清单见 [安全对齐检查清单](../procedure/safety-alignment-checklist.md)。

**没讲什么**

- 危害分类、攻击样本与分层抽样的具体口径：原文明确「不在本篇展开」，指向《48-eval-safety：安全评测》一篇[^posttrain-safety-alignment]。
- 具体阈值、数据集规模、模型型号、评测分数与日期：原文均未给出[^posttrain-safety-alignment]。
- 延伸阅读仅列出篇名，未给出链接或出处信息：Training a Helpful and Harmless Assistant with RLHF、Constitutional AI: Harmlessness from AI Feedback、Red Teaming Language Models with Language Models、Universal and Transferable Adversarial Attacks on Aligned Language Models、XSTest: A Test Suite for Identifying Exaggerated Safety Behaviours in Large Language Models[^posttrain-safety-alignment]。

[^posttrain-safety-alignment]: 30-posttrain-safety-alignment.md，《安全对齐：红队、拒答边界与过度拒答》
