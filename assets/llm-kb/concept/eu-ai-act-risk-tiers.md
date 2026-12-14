---
type: Concept
title: EU AI Act 风险分级：按用途四档
description: EU AI Act 按预期用途把 AI 系统分为不可接受、高风险、有限风险与最小风险四档，同一基础模型因用途不同可落入不同档位。
tags:
  - AI监管
  - EU AI Act
  - 风险分级
  - 合规
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T13:17:39+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:55:51+08:00
x-wiki-brain-content-hash: sha256:c5cb0b5f77f11097d6dbc33b9b61370ddf1a6eef6b6f48a63778cde662e82099
sources:
  - id: frontier-regulation
    resource: /raw/78-frontier-regulation.md
    title: 78-frontier-regulation.md
---

# EU AI Act 风险分级：按用途四档

## 现象

欧盟《人工智能法案》（AI Act）按风险从高到低把 AI 系统分为四档，核心思路不是「管模型」，而是「按用途定风险、按风险定义务」[^frontier-regulation]。

- **不可接受风险**：直接禁止。原文列举的例子包括社会评分、利用弱点操纵行为、无差别抓取人脸建库、工作与教育场景中的部分情绪识别，以及若干实时远程生物识别用途[^frontier-regulation]。
- **高风险**：附件清单列举的场景，涉及关键基础设施、教育招生、就业招聘、信贷与保险、公共服务、执法、移民、司法等；此类系统须满足一整套合规要求[^frontier-regulation]。
- **有限风险**：主要是透明度义务——聊天机器人须告知用户在与 AI 交互，深度伪造内容要标注，生成内容宜带机器可读标识[^frontier-regulation]。
- **最小风险**：其余场景（如垃圾邮件过滤、游戏 AI），不额外约束[^frontier-regulation]。

## 可能原因

分档结果取决于「预期用途」而不是「模型本身」：同一个基础模型用在客服是有限风险，用在简历筛选就是高风险[^frontier-regulation]。因此合规的第一步永远是写清预期用途，而不是先给模型贴标签[^frontier-regulation]。

档位一旦确定，义务随之分层：高风险系统提供者的义务接近传统产品安全（生命周期风险管理、数据治理、技术文档与自动日志、透明与人类监督、准确性与鲁棒性、网络安全，并通过合格评定）；通用人工智能模型（GPAI）提供者另有一套独立义务，被判定具有系统性风险的通用模型还要额外承担模型评估与对抗测试、系统性风险评估与缓解、严重事件报告与网络安全保护[^frontier-regulation]。角色与义务的对应关系见 [EU AI Act 按角色划分的义务](../concept/eu-ai-act-obligations-by-role.md)。

## 排查入口

判定一个用例落在哪一档，可按以下顺序自查：

1. 先写清预期用途与使用场景，这是分级的输入前提[^frontier-regulation]。
2. 对照禁止清单，确认是否属于不可接受风险（社会评分、操纵行为、无差别人脸建库、部分情绪识别、若干实时远程生物识别等）[^frontier-regulation]。
3. 对照附件清单，确认是否落在关键基础设施、教育招生、就业招聘、信贷与保险、公共服务、执法、移民、司法等高风险场景[^frontier-regulation]。
4. 若涉及面向用户的交互或合成内容，核对透明度义务（告知、标注、机器可读标识）[^frontier-regulation]。
5. 其余场景按最小风险处理，不额外约束[^frontier-regulation]。

分级结论要落到上线评审门槛上，具体做法见 [AI 风险分级与上线评审门槛](../concept/ai-risk-tiering-and-deployment-gates.md)；本页所依据的原文摘要见 [AI 监管：EU AI Act 与合规要点（资料页）](../source/frontier-regulation.md)。

需要注意的边界：开源豁免对自由开源的权重模型适用，但系统性风险相关的义务不豁免；只调用第三方接口也不等于没有义务，部署者义务独立存在[^frontier-regulation]。义务分阶段落地，规划时应查最新官方文本[^frontier-regulation]。

[^frontier-regulation]: 78-frontier-regulation.md，《AI 监管：EU AI Act 与合规要点》「风险分级」「GPAI 与高风险系统的义务分工」「常见误区」各节。
