---
type: Concept
title: GUI 元素定位：纯坐标、元素定位与混合
description: GUI 代理理解界面的三种落地方式：直接输出像素坐标、用可访问性树/DOM/OCR 抽取元素并编号、以及元素列表为主坐标兜底的混合方案。
tags:
  - GUI 代理
  - 元素定位
  - Computer Use
  - 可访问性树
  - Set-of-Mark
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:42:03+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:56:20+08:00
x-wiki-brain-content-hash: sha256:4b008b768f8ffa134150eeff06182ad6119025c1425a1514f9b741ef6fc17eea
sources:
  - id: agent-computer-use
    resource: /raw/57-agent-computer-use.md
    title: 57-agent-computer-use.md
---

# GUI 元素定位：纯坐标、元素定位与混合

GUI 代理的「截图-理解-动作」循环里，真正决定成败的是「理解」这一步怎么落地：模型如何把「我要点那个按钮」变成一个可执行的动作。原文给出三种做法——纯坐标、元素定位、混合[^agent-computer-use]。

## 现象

三种落地方式在稳定性与可审计性上表现明显不同：

- **纯坐标**：模型直接给出像素坐标。实现简单，但对分辨率、缩放、主题敏感，误差几个像素就可能点空[^agent-computer-use]。
- **元素定位**：先用可访问性树（accessibility tree）、DOM 或 OCR 抽取可交互元素，给每个元素编号，模型输出编号而不是坐标。这类似 Set-of-Mark 的做法，显著提升稳定性，也让动作可审计——点的是「编号 12 的按钮」而不是某个像素点[^agent-computer-use]。
- **混合**：元素列表为主、坐标兜底，用于画布、游戏、自定义控件这类没有语义信息的界面[^agent-computer-use]。

无论哪种方式，最终都要落到具体的动作上，例如 `click(x, y, button)`、`type(text)`、`key(combo)` 等，参见 [GUI 动作空间](../concept/gui-action-space.md)[^agent-computer-use]。

## 可能原因

定位方式之所以要分层，是因为失败源头不同：

- **视觉歧义**：两个长得一样的按钮、图标含义不明、文字被截断。缓解办法是元素语义优先于像素、先让模型描述再动作、对高风险动作要求二次确认[^agent-computer-use]。
- **界面本身没有语义信息**：画布、游戏、自定义控件抽不出可编号元素，只能退回坐标[^agent-computer-use]。
- **工程因素干扰坐标**：截图压缩与区域裁剪（全屏图很贵）、多显示器与 DPI 缩放、焦点窗口判定、等待渲染完成的时机，都会让「同一个像素」在不同环境下指向不同东西[^agent-computer-use]。
- **误差累积**：长任务里每步的小误差会叠加，二十步每步九成五正确，整体成功率只剩约三分之一[^agent-computer-use]。

这些失败模式与 [GUI 代理可靠性](../concept/gui-agent-reliability.md) 中归纳的视觉歧义、延迟与异步、状态漂移三类源头是同一批问题[^agent-computer-use]。

## 排查入口

定位不准时，按下面的顺序判断该换哪种方式：

1. **先问界面有没有可抽取的语义结构**：能拿到可访问性树、DOM 或 OCR 结果，就优先走元素定位并编号；拿不到再考虑坐标兜底[^agent-computer-use]。
2. **检查动作的前置条件与后置校验**：输入前必须确认焦点在正确的输入框，点击后要截图确认状态变化，而不是假定成功[^agent-computer-use]。
3. **检查等待策略**：动作后应显式等待某个可观测条件（元素出现或消失）并设超时，不要用固定 sleep 硬扛[^agent-computer-use]。
4. **检查状态漂移**：会话过期、页面跳转、弹窗遮挡、滚动位置变化都会让旧坐标失效；每个动作前重新截图核对状态，维护一份「我在哪个页面」的显式状态，关键步骤前做断言[^agent-computer-use]。
5. **缩小链路**：长任务要么缩短步骤，要么在中间设检查点回到已知状态，避免误差累积[^agent-computer-use]。

背景与整体框架见 [Computer Use 与 GUI 代理](../concept/computer-use-gui-agent.md)，原始资料摘要见 [Computer Use 与 GUI 代理（资料）](../source/agent-computer-use.md)[^agent-computer-use]。

[^agent-computer-use]: 57-agent-computer-use.md，《Computer Use 与 GUI 代理》——「截图-理解-动作循环」「可靠性」「实践建议」各节。
