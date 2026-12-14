---
type: Concept
title: GUI 代理的动作空间与前后置校验
description: GUI 代理的最小动作集合（点击、输入、按键、滚动、截图、等待、打开/切换窗口），以及动作要有前置条件与后置校验的设计原则。
tags:
  - GUI代理
  - Computer Use
  - 动作空间
  - 可靠性
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:42:03+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:56:13+08:00
x-wiki-brain-content-hash: sha256:2a5b75a6d0f201503351c5d569cf293b2eb833b61e2916309e0e6bb3fabe10df
sources:
  - id: agent-computer-use
    resource: /raw/57-agent-computer-use.md
    title: 57-agent-computer-use.md
---

# GUI 代理的动作空间与前后置校验

## 现象

GUI 代理（Computer Use）通过截屏—理解—动作的循环直接操作图形界面，其最小可用动作集合为：`click(x, y, button)` 与 `double_click`、`type(text)`（先聚焦目标输入框）、`key(combo)`（快捷键、回车、Tab、Ctrl 或 Cmd 组合）、`scroll(dx, dy)` 与 `move + drag`、`screenshot()` 与 `wait(ms)`、`open(app)` 与 `switch_window`[^agent-computer-use]。

动作的「落点」有三种表达方式，稳定性依次递增：

- **纯坐标**：模型直接给像素坐标，实现简单，但对分辨率、缩放、主题敏感，误差几个像素就可能点空[^agent-computer-use]。
- **元素定位**：先用可访问性树、DOM 或 OCR 抽取可交互元素并编号，模型输出编号而不是坐标，类似 Set-of-Mark 的做法，显著提升稳定性，也让动作可审计——点的是「编号 12 的按钮」而不是某个像素点[^agent-computer-use]。
- **混合**：元素列表为主、坐标兜底，用于画布、游戏、自定义控件这类没有语义信息的界面[^agent-computer-use]。

典型失败表现是「动作发出去了但界面没变」或「点到了长得一样的另一个按钮」，以及长任务中误差累积：二十步每步九成五正确，整体成功率只剩约三分之一[^agent-computer-use]。

## 可能原因

原文把 GUI 代理的失败归为三个源头[^agent-computer-use]：

1. **视觉歧义**：两个长得一样的按钮、图标含义不明、文字被截断。
2. **延迟与异步**：点了没反应、加载中、弹窗动画，动作发出时界面尚未进入可交互状态。
3. **状态漂移**：会话过期、页面跳转、弹窗遮挡、滚动位置变化，代理仍按旧状态发动作。

从动作设计角度看，根因往往是缺少**前置条件**与**后置校验**：输入前没有确认焦点在正确的输入框，点击后没有截图确认状态变化，而是假定成功[^agent-computer-use]。此外，工程细节如截图压缩与区域裁剪、多显示器与 DPI 缩放、焦点窗口判定、等待渲染完成的时机，也会放大上述问题[^agent-computer-use]。

## 排查入口

按动作生命周期逐段核对：

1. **动作前**：重新截图核对当前状态，维护一份「我在哪个页面」的显式状态，关键步骤前做断言[^agent-computer-use]。
2. **动作前（输入类）**：确认焦点落在正确的输入框；文本输入尽量整段写入而不是逐字模拟，除非目标应用需要逐键事件[^agent-computer-use]。
3. **动作后**：截图确认状态变化，而不是假定成功[^agent-computer-use]。
4. **等待策略**：动作后显式等待某个可观测条件（元素出现或消失）并设超时，不要用固定 sleep 硬扛[^agent-computer-use]。
5. **高风险动作**：要求二次确认；支付、删除、发送消息、修改权限、安装软件等必须人工确认，且确认界面要显示具体内容（发给谁、金额多少、删什么）[^agent-computer-use]。
6. **长链路**：缩短链路或在中间设检查点回到已知状态；给每个任务设步数与时间上限，失败时保存截图用于归因[^agent-computer-use]。

相关背景见 [Computer Use 与 GUI 代理](../concept/computer-use-gui-agent.md)、[GUI 元素定位](../concept/gui-element-grounding.md)、[GUI 代理可靠性](../concept/gui-agent-reliability.md)，原始资料摘要见 [57-agent-computer-use.md](../source/agent-computer-use.md)。

[^agent-computer-use]: 57-agent-computer-use.md，「动作空间」「截图-理解-动作循环」「可靠性」「安全」「实践建议」各节。
