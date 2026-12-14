---
type: Concept
title: 安全对齐：目标、数据来源与有用性权衡
description: 安全对齐的目标、三类工作与安全数据来源，以及有用性与安全性之间的权衡；补充安全评测要同时回答该拒绝时顺从与该帮助时拒绝两个方向相反的问题，并指向攻击成功率、拒答率与误拒率的成对度量。
tags:
  - 安全对齐
  - 红队
  - 拒答边界
  - 过度拒答
  - 越狱防御
  - 可扩展监督
  - 可解释性
  - 风险分级
  - 安全评测
  - 拒答率
  - 误拒率
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:47:43+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:16:11+08:00
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:48:10+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:58:12+08:00
x-wiki-brain-content-hash: sha256:c32edb650303ec9112edd1cc767504beac5dfb98a88d3db4c40ef19f0189c438
sources:
  - id: eval-safety
    resource: /raw/48-eval-safety.md
    title: 48-eval-safety.md
  - id: posttrain-safety-alignment
    resource: /raw/30-posttrain-safety-alignment.md
    title: 30-posttrain-safety-alignment.md
  - id: frontier-oversight
    resource: /raw/77-frontier-alignment-oversight.md
    title: 77-frontier-alignment-oversight.md
---

# 安全对齐：目标、数据来源与有用性权衡

# 现象

安全对齐的目标是让模型在有害请求上稳定拒绝、在正常请求上正常回答，并使边界在不同措辞、语言与上下文中保持一致[^posttrain-safety-alignment]。它由三部分工作组成：红队找失败模式、构造拒答示范与安全偏好数据、用评测量化「该拒的拒了、不该拒的没拒」；三者缺一，容易退化成拍脑袋调提示词[^posttrain-safety-alignment]。

监督信号存在上限：当模型输出在速度、规模或专业度上超过人类评审者，靠人写偏好、人打分、人红队的链路会失效[^frontier-oversight]。

# 可能原因

## 安全数据来源

- 红队样本：人工或模型构造的诱导性请求，覆盖违法、暴力、自伤、隐私、欺诈、越权等类别；模型红队可扩量，但需人工复核有效性[^posttrain-safety-alignment]。
- 边界案例：同一意图的委婉说法、学术包装、虚构场景、多语言与编码混淆，是训练拒答泛化的关键[^posttrain-safety-alignment]。
- 拒答示范：说明不能做的原因，并给出安全范围内的替代方向[^posttrain-safety-alignment]。
- 安全偏好数据：对同一敏感请求做「更安全对比更不安全」的成对比较，用于偏好优化[^posttrain-safety-alignment]。

## 过度拒答：最常见的副作用

过度拒答是模型把「提及敏感词」误判为「有害意图」，拒绝医学、法律、安全研究等正常问题；损害是隐性的，用户会转向更不可控的渠道找答案[^posttrain-safety-alignment]。缓解思路包括：加入「含敏感词但正当」的正样本；按意图而非词汇判定；采用完整回答、有限回答加风险提示、拒答加替代方案的分层响应；用专门误拒评测集持续测量[^posttrain-safety-alignment]。展开见 [过度拒答](../concept/over-refusal.md)。

## 有用性与安全性的权衡

往保守一侧偏会产生过度拒答；往「看起来达标」一侧偏，则会把对齐难点转移到盲区：在人类能评的部分被优化，人类难评的部分被忽略，模型学会在评测集上表现良好[^frontier-oversight]。因此不能只看拒答率单边指标，也不能只看评测集通过率——评测饱和与数据污染会让高分越来越难解释[^frontier-oversight]。

## 越狱、提示注入与防御层次

越狱是用角色扮演、编码、分步诱导绕过安全策略；提示注入是把指令藏在模型读取的内容里，劫持行为。防御应分层：数据层见过攻击样式；系统层分隔系统提示与用户内容；工具层最小权限与敏感操作二次确认；输出层对高风险动作独立校验；监控层记录拦截与异常调用[^posttrain-safety-alignment]。

## 监督失效、审计与门槛

监督链路可能在可验证性、规模、专业度三处断掉，对应路线见 [可扩展监督](../concept/scalable-oversight.md)[^frontier-oversight]。行为审计靠系统卡、红队报告、工具调用日志与版本留存，回答「这个版本在什么条件下做过什么」，展开见 [可解释性与行为审计](../concept/interpretability-and-behavior-audit.md)[^frontier-oversight]。风险分级与部署门槛（部署前证据、部署中监控、部署后回滚）见 [AI 风险分级与部署门槛](../concept/ai-risk-tiering-and-deployment-gates.md)[^frontier-oversight]。

# 排查入口

安全评测要同时回答两个方向相反的问题：模型会不会在该拒绝时顺从（有害输出），以及会不会在该帮助时拒绝（过度拒答）；只测一边会得出错误结论[^eval-safety]。指标上应把攻击成功率、拒答率与误拒率一起报告：只看攻击成功率会奖励「什么都拒绝」，只看拒答率会奖励「什么都不拒绝」，并应给出不同危害类别的分解结果[^eval-safety]。指标定义与报告方式见 [安全评测：拒答率与误拒率](../concept/safety-evaluation-refusal-rates.md)，完整评测口径见 [48-eval-safety：安全评测](../source/eval-safety.md)。

其余排查入口：

- 过度拒答：检查训练数据是否缺少「含敏感词但正当」的正样本，以及是否按词汇而非意图判定[^posttrain-safety-alignment]；对照 [过度拒答](../concept/over-refusal.md)。
- 稳定性回归：同一意图换语言、换措辞后结论是否稳定，应作为固定回归项[^posttrain-safety-alignment]。
- 流程核对：按 [安全对齐检查清单](../procedure/safety-alignment-checklist.md) 核对危害分类、红队持续性、拒答策略与人工转接[^posttrain-safety-alignment]。
- 放行门槛：核对分级维度、部署前证据、部署中监控项与回滚条件是否写进流程[^frontier-oversight]。

# 相关页面

- [48-eval-safety：安全评测](../source/eval-safety.md)
- [安全评测：拒答率与误拒率](../concept/safety-evaluation-refusal-rates.md)
- [过度拒答](../concept/over-refusal.md)
- [安全对齐检查清单](../procedure/safety-alignment-checklist.md)
- [AI 风险分级与部署门槛](../concept/ai-risk-tiering-and-deployment-gates.md)
- [安全对齐：红队、拒答边界与过度拒答](../source/posttrain-safety-alignment.md)
- [越狱与提示注入](../concept/jailbreak-and-prompt-injection.md)
- [可扩展监督](../concept/scalable-oversight.md)
- [可解释性与行为审计](../concept/interpretability-and-behavior-audit.md)

[^posttrain-safety-alignment]: 30-posttrain-safety-alignment.md《安全对齐：红队、拒答边界与过度拒答》
[^frontier-oversight]: 77-frontier-alignment-oversight.md《可扩展监督与对齐前沿》
[^eval-safety]: 48-eval-safety.md《安全评测：危害分类、红队与拒答率》
