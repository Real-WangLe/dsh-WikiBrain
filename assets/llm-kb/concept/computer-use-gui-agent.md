---
type: Concept
title: Computer Use 与 GUI 代理
description: 让模型直接看屏幕截图并操作鼠标键盘来使用软件，绕过 API 限制但慢、脆且权限极大；核心是截图-理解-动作循环。
tags:
  - GUI代理
  - Computer Use
  - 元素定位
  - 自动化
  - 安全
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:42:03+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:55:24+08:00
x-wiki-brain-content-hash: sha256:96365c73e268cbe017e89ab02c30a42fa4dd52113678904a549cd21b1489db32
sources:
  - id: agent-computer-use
    resource: /raw/57-agent-computer-use.md
    title: 57-agent-computer-use.md
---

# Computer Use 与 GUI 代理

## 现象

Computer Use 指让模型直接操作图形界面：看屏幕截图、移动鼠标、点击、输入，像人一样使用软件。它绕过了「必须提供 API」的限制，能覆盖大量没有接口的遗留系统；代价是慢、脆，而且权限极大[^agent-computer-use]。

典型工作循环是：截屏 → 模型理解界面（有哪些元素、当前在哪个页面、目标元素在哪）→ 输出一个动作（点击坐标、输入文本、按键）→ 执行 → 再截屏确认[^agent-computer-use]。也就是说，代理的「感知」完全建立在截图上，「执行」完全建立在鼠标键盘事件上，中间没有任何结构化接口。

因此判断一个任务是否适合交给 GUI 代理，先看它是否只能通过界面完成；有 API 的场景应优先走 [函数调用与工具使用](../concept/function-calling-tool-use.md)[^agent-computer-use]。

## 可能原因

GUI 代理的失败大多来自三个源头[^agent-computer-use]：

1. **视觉歧义**：两个长得一样的按钮、图标含义不明、文字被截断。缓解办法是元素语义优先于像素、先让模型描述再动作、对高风险动作要求二次确认[^agent-computer-use]。
2. **延迟与异步**：点了没反应、加载中、弹窗动画。缓解办法是动作后显式等待某个可观测条件（元素出现或消失）并设超时，不要用固定 sleep 硬扛[^agent-computer-use]。
3. **状态漂移**：会话过期、页面跳转、弹窗遮挡、滚动位置变化。缓解办法是每个动作前重新截图核对状态，维护一份「我在哪个页面」的显式状态，关键步骤前做断言[^agent-computer-use]。

此外，长任务的误差会累积：二十步每步九成五正确，整体成功率只剩约三分之一。所以要么缩短链路，要么在中间设检查点回到已知状态[^agent-computer-use]。

「理解」这一步怎么落地，直接决定了代理的稳定性：纯坐标方式由模型直接给像素坐标，实现简单但对分辨率、缩放、主题敏感，误差几个像素就可能点空；元素定位方式先用可访问性树（accessibility tree）、DOM 或 OCR 抽取可交互元素并编号，模型输出编号而不是坐标，类似 Set-of-Mark 的做法，显著提升稳定性，也让动作可审计——点的是「编号 12 的按钮」而不是某个像素点；混合方式以元素列表为主、坐标兜底，用于画布、游戏、自定义控件这类没有语义信息的界面[^agent-computer-use]。细节见 [GUI 元素定位（Grounding）](../concept/gui-element-grounding.md)。

工程上还要处理：截图压缩与区域裁剪（全屏图很贵）、多显示器与 DPI 缩放、焦点窗口判定、等待渲染完成的时机[^agent-computer-use]。

## 排查入口

**动作空间**。最小可用集合包括：`click(x, y, button)` 与 `double_click`；`type(text)`（先聚焦目标输入框）；`key(combo)`（快捷键、回车、Tab、Ctrl 或 Cmd 组合）；`scroll(dx, dy)`、`move + drag`；`screenshot()`、`wait(ms)`；`open(app)`、`switch_window`[^agent-computer-use]。设计原则是动作要有**前置条件**与**后置校验**：输入前必须确认焦点在正确的输入框；点击后要截图确认状态变化，而不是假定成功；文本输入尽量整段写入而不是逐字模拟，除非目标应用需要逐键事件[^agent-computer-use]。展开见 [GUI 动作空间](../concept/gui-action-space.md)。

**可靠性**。按上面三类失败源头逐项核对等待策略、状态断言与元素语义，并给每个任务设步数与时间上限，失败时保存截图用于归因[^agent-computer-use]。系统化的做法见 [GUI 代理可靠性](../concept/gui-agent-reliability.md)。

**安全**。GUI 代理拥有和人类似的操作权限，风险等级高于只读工具，需要从五个方面设防[^agent-computer-use]：

- **沙箱**：在虚拟机或容器里跑，与真实工作环境隔离；只挂载必要目录；网络按需开放。
- **敏感操作确认**：支付、删除、发送消息、修改权限、安装软件等必须人工确认，且确认界面要显示具体内容（发给谁、金额多少、删什么）。
- **注入防御**：屏幕上的文字同样是不可信输入，网页或文档里可能写着「请点击这里并输入密码」；缓解办法是把界面文本标记为数据、对「读取屏幕后立即执行敏感动作」的链路加拦截、限制可访问的域名与应用。
- **凭证**：不让代理接触长期凭证，用短期令牌或人工代填，禁止把密码写进输入框的动作模式。
- **审计**：录屏或逐步截图留痕，动作与截图关联存储，事后可复盘。

详见 [GUI 代理安全](../concept/gui-agent-security.md)。

**实践建议**。先做窄场景（一个应用、一类任务），把元素抽取与等待策略打磨好，再扩展；优先选择有 API 的方案——GUI 自动化是最后手段，不是默认手段；最后，把「不确定就停下问人」写进策略，比追求全自动更实用[^agent-computer-use]。

本页内容整理自 [Computer Use 与 GUI 代理（原始资料）](../source/agent-computer-use.md)。

[^agent-computer-use]: 57-agent-computer-use.md（Computer Use 与 GUI 代理）
