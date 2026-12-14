---
type: Concept
title: 渐进披露与上下文预算
description: 技能先只加载名称与描述这类元数据，判断相关后再读正文、按需打开附件或执行脚本，使大量技能并存也不撑爆上下文；对应描述必须自足、正文只写「不做就会错」的内容、附件按需读取三条纪律，反面模式是大而全的长手册。
tags:
  - 技能
  - 上下文
  - 提示工程
  - 渐进披露
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:35:23+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:43+08:00
x-wiki-brain-content-hash: sha256:d14b53724399b154f48f2bcbc960a6e94ead4096b9139a8679c3180b65c7d96d
sources:
  - id: agent-skills
    resource: /raw/53-agent-skills.md
    title: 53-agent-skills.md
---

# 渐进披露与上下文预算

# 现象

技能数量一多，上下文预算就会被占满：如果一次性把技能正文与附件全部塞进上下文，加载即占满预算，模型反而抓不住重点[^agent-skills]。渐进披露要解决的就是这个问题——让几十个技能同时存在也不会撑爆上下文[^agent-skills]。

# 可能原因

- **大而全的技能**：一份几千行的手册，加载即占满预算，模型反而抓不住重点，这是典型的反面模式[^agent-skills]。
- **描述不自足**：只读描述判断不出该不该用，只能退回去读正文，元数据这一层就失效了[^agent-skills]。
- **正文塞背景知识**：正文没有只保留「不做就会错」的内容，把背景知识也写进正文，抬高了每次加载的成本[^agent-skills]。
- **附件一次性读取**：把整个目录一次性塞进去，而不是按需打开[^agent-skills]。

# 排查入口

先确认技能是否按渐进披露的机制组织：**先只加载元数据**（名称与描述，通常只有几十个 token），模型判断相关后再读正文，需要时再打开附件或执行脚本[^agent-skills]。常见实现用一份带元数据的说明文件（如 `SKILL.md` 加 YAML frontmatter）作为入口，同目录放脚本与参考文档，入口文件宜短，细节放附件[^agent-skills]。

再逐条核对三条纪律[^agent-skills]：

1. 描述必须自足——只读描述就能判断该不该用。
2. 正文只写「不做就会错」的内容，背景知识放附件。
3. 附件按需读取，不要把整个目录一次性塞进去。

最后看粒度与长度：保持单个技能只做一件事，长度控制在一屏能读完；从自己重复三次以上的任务开始写第一个技能，先写描述与验收标准，再补步骤——很多技能失败是因为描述没写清触发条件，而不是步骤不详细[^agent-skills]。

这套机制是 [Agent Skills](../concept/agent-skills.md) 的核心设计，原文见 [53-agent-skills.md](../source/agent-skills.md)。

[^agent-skills]: 53-agent-skills.md，「渐进披露与上下文预算」「技能的结构」「实践建议」三节
