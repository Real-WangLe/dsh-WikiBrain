---
type: Concept
title: 仓库理解：检索、符号定位与探查笔记
description: 大仓库远超上下文窗口，理解靠检索、符号定位、结构地图、测试驱动与按需展开五种手段，并用一份跨上下文压缩保留的探查笔记记录已确认事实、可疑位置与待验证假设。
tags:
  - 软件工程Agent
  - 仓库理解
  - 代码检索
  - 上下文管理
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:43:46+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:58:34+08:00
x-wiki-brain-content-hash: sha256:f2b1d4dced369c17c4588ea3e8944c6b388805edc0bd670a23f7da7b67a6e175
sources:
  - id: agent-swe
    resource: /raw/58-agent-swe.md
    title: 58-agent-swe.md
---

# 仓库理解：检索、符号定位与探查笔记

## 现象

- 真实代码仓库的体量远超 Agent 的上下文窗口，无法靠「通读」建立理解[^agent-swe]。
- 一上来就把大文件全量读入，上下文很快被占满，真正需要的信息反而挤不进来[^agent-swe]。
- 定位不到问题入口，只能在猜测的位置反复微调，迭代次数耗尽仍未收敛[^agent-swe]。
- 上下文被压缩后，之前查到的结论消失，Agent 重新走一遍已经走过的路[^agent-swe]。

## 可能原因

- 把「理解仓库」等同于「读完仓库」，忽略了理解实际由「检索、定位、验证」构成[^agent-swe]。
- 缺少仓库的粗粒度结构模型（目录树、构建文件、测试目录布局），不知道去哪里找[^agent-swe]。
- 只用纯文本搜索，没有利用语言服务（LSP）的结构化查询，符号同名或跨文件引用时容易找错[^agent-swe]。
- 探查得到的中间结论只存在于对话上下文里，没有落成可跨压缩保留的载体[^agent-swe]。

## 排查入口

按以下五种手段依次缩小范围，而不是通读代码[^agent-swe]：

1. **检索**：用关键词或正则搜索，按文件路径与命名约定缩小范围；先用报错信息里的符号名做精确搜索，通常一步就能定位到入口[^agent-swe]。
2. **符号定位**：跳转到定义、查找引用、看类型签名与调用链；有语言服务（LSP）时优先用结构化查询，比纯文本搜索准[^agent-swe]。
3. **结构地图**：读目录树、构建文件、测试目录布局，先建立「这个仓库怎么组织」的粗模型[^agent-swe]。
4. **测试驱动**：先找相关测试，从测试反推预期行为；很多任务的关键信息就在测试断言里[^agent-swe]。
5. **按需展开**：先看函数签名与注释，需要时再读实现，避免一上来把大文件全量读入[^agent-swe]。

同时让 Agent 维护一份「探查笔记」，记录三类内容：已确认的事实、可疑位置、待验证假设；压缩上下文时这份笔记必须保留[^agent-swe]。

理解之后的改动与验证环节见 [补丁生成与验证](../concept/swe-patch-verification.md)，注意「测试通过不等于修对了」[^agent-swe]。上下文压缩与长期记忆的机制分别见 [Agent 上下文管理](../concept/agent-context-management.md) 与 [Agent 记忆](../concept/agent-memory.md)；本页所依据的原始资料摘要见 [58-agent-swe.md](../source/agent-swe.md)。

[^agent-swe]: 58-agent-swe.md，「仓库理解」与「补丁生成与验证」两节。
