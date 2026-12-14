---
type: Procedure
title: Computer Use 代理落地检查清单
description: 从窄场景与单一应用起步，先打磨元素抽取与等待策略，优先 API 方案，给任务设步数与时间上限，失败保存截图，并把不确定就停下问人写进策略。
tags:
  - GUI代理
  - Computer Use
  - 落地检查
  - 自动化
  - 安全
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:42:03+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:06+08:00
x-wiki-brain-content-hash: sha256:34bde3fcdaae8f7abb288df19584551b77bcdd2d12bfb7144575b8376f746bb4
sources:
  - id: agent-computer-use
    resource: /raw/57-agent-computer-use.md
    title: 57-agent-computer-use.md
---

# Computer Use 代理落地检查清单

## 适用条件

- 目标系统没有可用的 API，只能通过图形界面操作；此时 GUI 自动化是最后手段，不是默认手段[^agent-computer-use]。
- 任务链路相对固定、可枚举，能拆成「截屏—理解—动作」的循环[^agent-computer-use]。
- 已经接受它的代价：慢、脆，而且权限极大[^agent-computer-use]。
- 需要先理解这类代理的基本形态，见 [Computer Use 与 GUI 代理](../concept/computer-use-gui-agent.md)；本清单的原始依据是 [57-agent-computer-use.md](../source/agent-computer-use.md)。

## 步骤

1. 先做方案筛选：优先选择有 API 的方案，确认确实没有接口后，再考虑 GUI 自动化[^agent-computer-use]。
2. 收窄场景：先做一个应用、一类任务，把元素抽取与等待策略打磨好，再扩展[^agent-computer-use]。
3. 选定「理解」的落地方式：优先用可访问性树、DOM 或 OCR 抽取可交互元素并给每个元素编号，让模型输出编号而不是坐标；画布、游戏、自定义控件这类没有语义信息的界面再用坐标兜底[^agent-computer-use]。做法细节见 [GUI 元素定位](../concept/gui-element-grounding.md)。
4. 定义最小可用动作集合：`click(x, y, button)` 与 `double_click`、`type(text)`、`key(combo)`、`scroll(dx, dy)`、`move + drag`、`screenshot()`、`wait(ms)`、`open(app)`、`switch_window`[^agent-computer-use]。动作空间设计见 [GUI 动作空间](../concept/gui-action-space.md)。
5. 给每个动作补前置条件与后置校验：输入前确认焦点在正确的输入框，点击后截图确认状态变化，而不是假定成功[^agent-computer-use]。
6. 把固定 sleep 换成可观测条件等待：动作后显式等待某个元素出现或消失，并设超时[^agent-computer-use]。
7. 每个动作前重新截图核对状态，维护一份「我在哪个页面」的显式状态，关键步骤前做断言[^agent-computer-use]。
8. 处理工程细节：截图压缩与区域裁剪（全屏图很贵）、多显示器与 DPI 缩放、焦点窗口判定、等待渲染完成的时机[^agent-computer-use]。
9. 控制链路长度：长任务误差会累积，二十步每步九成五正确，整体成功率只剩约三分之一；要么缩短链路，要么在中间设检查点回到已知状态[^agent-computer-use]。失败来源与缓解见 [GUI 代理可靠性](../concept/gui-agent-reliability.md)。
10. 放进沙箱：在虚拟机或容器里跑，与真实工作环境隔离，只挂载必要目录，网络按需开放[^agent-computer-use]。
11. 给敏感操作加人工确认：支付、删除、发送消息、修改权限、安装软件等必须人工确认，且确认界面要显示具体内容（发给谁、金额多少、删什么）[^agent-computer-use]。
12. 做注入防御：把屏幕上的界面文本标记为数据，对「读取屏幕后立即执行敏感动作」的链路加拦截，限制可访问的域名与应用[^agent-computer-use]。
13. 管住凭证：不让代理接触长期凭证，用短期令牌或人工代填，禁止把密码写进输入框的动作模式[^agent-computer-use]。安全要求汇总见 [GUI 代理安全](../concept/gui-agent-security.md)。
14. 留审计痕迹：录屏或逐步截图留痕，动作与截图关联存储，事后可复盘[^agent-computer-use]。
15. 给每个任务设步数与时间上限，失败时保存截图用于归因[^agent-computer-use]。
16. 把「不确定就停下问人」写进策略，比追求全自动更实用[^agent-computer-use]。

## 注意

- 视觉歧义是主要失败源之一：两个长得一样的按钮、图标含义不明、文字被截断；缓解办法是元素语义优先于像素、先让模型描述再动作、对高风险动作要求二次确认[^agent-computer-use]。
- 文本输入尽量整段写入而不是逐字模拟，除非目标应用需要逐键事件[^agent-computer-use]。
- 延迟与异步（点了没反应、加载中、弹窗动画）不要用固定 sleep 硬扛[^agent-computer-use]。
- 状态漂移（会话过期、页面跳转、弹窗遮挡、滚动位置变化）靠每步重新截图与显式状态维护来兜底[^agent-computer-use]。
- 如果任务本身是工具/API 调用而非界面操作，改用 [工具调用生产落地检查清单](./tool-calling-production-checklist.md)。

[^agent-computer-use]: 57-agent-computer-use.md（Computer Use 与 GUI 代理：截图-理解-动作循环、动作空间、可靠性、安全、实践建议）
