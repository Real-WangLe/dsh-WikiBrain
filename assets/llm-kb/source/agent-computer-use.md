---
type: Source
title: Computer Use 与 GUI 代理（资料摘要）
description: 一份讲 Computer Use 的资料：截图-理解-动作循环、坐标与元素定位两种落地方式、最小动作空间、三类可靠性失败源、安全边界与实践建议。
tags:
  - Computer Use
  - GUI 代理
  - 界面自动化
  - 安全边界
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:42:03+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:59+08:00
x-wiki-brain-content-hash: sha256:3e46cf999618e88372a461652ebb2302b9f8b4a5b24595a80509d0a8fae5adbe
sources:
  - id: agent-computer-use
    resource: /raw/57-agent-computer-use.md
    title: 57-agent-computer-use.md
---

# Computer Use 与 GUI 代理（资料摘要）

# 资料信息

- 原始文件：`/raw/57-agent-computer-use.md`，本页为其内容摘要[^agent-computer-use]。
- 标题：Computer Use 与 GUI 代理[^agent-computer-use]。
- 作者、版本号、生效日期：原文未给出。
- 文末列有延伸阅读四项：Computer Use (Anthropic) 官方文档、Set-of-Mark Prompting、OSWorld 基准、WebArena[^agent-computer-use]。

# 覆盖范围

**讲了什么**

- 定义：Computer Use 指让模型直接操作图形界面——看屏幕截图、移动鼠标、点击、输入，像人一样使用软件；它绕过「必须提供 API」的限制，能覆盖大量没有接口的遗留系统，代价是慢、脆、权限极大[^agent-computer-use]。详见 [Computer Use 与 GUI 代理](../concept/computer-use-gui-agent.md)。
- 循环结构：截屏 → 模型理解界面（有哪些元素、当前在哪个页面、目标元素在哪）→ 输出一个动作 → 执行 → 再截屏确认[^agent-computer-use]。
- 「理解」的两种落地方式：纯坐标（模型直接给像素坐标，对分辨率、缩放、主题敏感，误差几个像素就可能点空）与元素定位（用可访问性树、DOM 或 OCR 抽取可交互元素并编号，模型输出编号而非坐标，类似 Set-of-Mark，稳定性更高且动作可审计）；另有混合方式，以元素列表为主、坐标兜底，用于画布、游戏、自定义控件这类没有语义信息的界面[^agent-computer-use]。详见 [GUI 元素定位](../concept/gui-element-grounding.md)。
- 工程细节：截图压缩与区域裁剪（全屏图很贵）、多显示器与 DPI 缩放、焦点窗口判定、等待渲染完成的时机[^agent-computer-use]。
- 最小动作空间：`click(x, y, button)` 与 `double_click`、`type(text)`（先聚焦目标输入框）、`key(combo)`、`scroll(dx, dy)` 与 `move + drag`、`screenshot()` 与 `wait(ms)`、`open(app)` 与 `switch_window`；设计原则是动作要有前置条件与后置校验，文本输入尽量整段写入而非逐字模拟，除非目标应用需要逐键事件[^agent-computer-use]。详见 [GUI 动作空间](../concept/gui-action-space.md)。
- 可靠性三类失败源：视觉歧义、延迟与异步、状态漂移，各自给出了缓解办法；并指出长任务误差会累积——二十步每步九成五正确，整体成功率只剩约三分之一，因此要么缩短链路，要么在中间设检查点回到已知状态[^agent-computer-use]。详见 [GUI 代理可靠性](../concept/gui-agent-reliability.md)。
- 安全边界：沙箱隔离、敏感操作人工确认（确认界面要显示具体内容）、注入防御（屏幕上的文字同样是不可信输入）、凭证管理（不让代理接触长期凭证）、审计留痕（录屏或逐步截图，动作与截图关联存储）[^agent-computer-use]。详见 [GUI 代理安全边界](../concept/gui-agent-security.md)。
- 实践建议：先做窄场景（一个应用、一类任务），打磨元素抽取与等待策略后再扩展；优先选择有 API 的方案，GUI 自动化是最后手段；给每个任务设步数与时间上限，失败时保存截图用于归因；把「不确定就停下问人」写进策略[^agent-computer-use]。可对照 [Computer Use 部署检查清单](../procedure/computer-use-deployment-checklist.md) 使用。

**没讲什么**

- 没有给出任何具体产品的实现细节、模型名称或版本号[^agent-computer-use]。
- 没有给出具体的超时数值、步数上限、重试次数等可量化阈值，只提出「设上限」的原则[^agent-computer-use]。
- 没有给出沙箱、令牌、审计日志的具体配置方法或工具选型[^agent-computer-use]。
- 没有给出各失败源的发生率或基准测试数据，仅引用 OSWorld、WebArena 作为延伸阅读[^agent-computer-use]。

[^agent-computer-use]: 57-agent-computer-use.md（Computer Use 与 GUI 代理）
