---
type: Procedure
title: 技能编写与维护检查清单
description: 从重复三次以上的任务开始写第一个技能，先写描述与验收标准再补步骤，保持单个技能只做一件事且一屏可读完，并配代表性输入做触发与不触发的回归、统计触发率与成功率、定期清理长期未被触发的技能。
tags:
  - 技能
  - 提示工程
  - 上下文预算
  - 质量回归
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:35:23+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:02+08:00
x-wiki-brain-content-hash: sha256:afdf8dc28121a53ed63b970acbaf77661d49e4f382524d0583cedfcc69ca4c13
sources:
  - id: agent-skills
    resource: /raw/53-agent-skills.md
    title: 53-agent-skills.md
---

# 技能编写与维护检查清单

## 适用条件

- 同一类任务已经重复出现三次以上，每次都要重新解释流程与判断标准时，值得把它固化成技能[^agent-skills]。
- 内容需要判断才用、且比较长，不适合塞进系统提示；如果内容每次都要用且很短，留在系统提示即可[^agent-skills]。
- 会污染主上下文或需要并行的部分，交给子代理，而不是写进技能正文[^agent-skills]。

技能与提示、工具、子代理的分工见 [Agent Skills](../concept/agent-skills.md)；技能为什么能按需加载、不撑爆上下文，见 [渐进披露与上下文预算](../concept/progressive-disclosure-context-budget.md)。

## 步骤

1. 选定任务：挑自己重复三次以上的任务作为第一个技能，不要一上来就写通用大技能[^agent-skills]。
2. 先写描述：一句话说明「做什么」加「什么时候用」，必须包含触发词，而不只是能力介绍——描述是路由的主要依据[^agent-skills]。
3. 写触发条件：分别列出正向信号（用户提到什么、文件出现什么特征）与负向信号（什么情况下不要用）[^agent-skills]。
4. 写验收标准：明确怎么算做完、常见错误是什么；先写描述与验收标准，再补步骤[^agent-skills]。
5. 补步骤：写成有序的操作清单，每步可执行、可判断成败，分支与终止条件写清楚[^agent-skills]。
6. 列工具与资源：写清需要哪些工具、模板、脚本、参考资料，以及各自的路径与用途[^agent-skills]。
7. 划边界：写明不做什么、遇到什么情况要交回给人[^agent-skills]。
8. 控制体量：保持单个技能只做一件事，长度控制在一屏能读完；入口文件宜短，细节放附件[^agent-skills]。
9. 配代表性输入做回归：至少验证「该触发时触发、不该触发时不触发」[^agent-skills]。
10. 度量：统计触发率、成功率、平均步数，并区分「该用没用」（描述写错）与「用了但失败」（步骤写错）两类问题[^agent-skills]。
11. 定期清理：很久没被触发的技能要么删掉，要么改描述[^agent-skills]。

## 注意

- 渐进披露的三条纪律：描述必须自足，只读描述就能判断该不该用；正文只写「不做就会错」的内容，背景知识放附件；附件按需读取，不要把整个目录一次性塞进去[^agent-skills]。
- 反面模式是「大而全」的技能：一份几千行的手册，加载即占满预算，模型反而抓不住重点[^agent-skills]。
- 很多技能失败是因为描述没写清触发条件，而不是步骤不详细[^agent-skills]。
- 可组合：技能之间通过明确的输入输出衔接，不要在技能内部隐式假设另一个技能已运行；公共部分抽成共享附件[^agent-skills]。
- 可审计：技能要版本化，记录谁改了什么；含脚本时脚本要可审阅，避免运行期从网络直接拉取并执行[^agent-skills]。
- 来自第三方的技能应视为不可信代码——技能本质上是给模型看的指令，同样可能被注入[^agent-skills]。
- 常见实现用一份带元数据的说明文件（如 `SKILL.md` 加 YAML frontmatter）作为入口，同目录放脚本与参考文档[^agent-skills]。

本页内容整理自 [Agent Skills：把流程与知识打包成可复用技能](../source/agent-skills.md)。

[^agent-skills]: 53-agent-skills.md，《Agent Skills：把流程与知识打包成可复用技能》
