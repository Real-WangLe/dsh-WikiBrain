---
type: Concept
title: GUI 代理的安全边界：沙箱、敏感操作与注入防御
description: GUI 代理拥有接近人的操作权限，需在虚拟机/容器中运行、对支付删除等敏感操作人工确认、把屏幕文本视为不可信输入、避免长期凭证并保留录屏审计。
tags:
  - GUI代理
  - Computer Use
  - 安全
  - 沙箱
  - 提示注入
  - 审计
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:42:03+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:56:18+08:00
x-wiki-brain-content-hash: sha256:3f9c067f923ff3a28a6f6da6d043cd389085d872a09b3b3cb4e9cc9ddc4c223a
sources:
  - id: agent-computer-use
    resource: /raw/57-agent-computer-use.md
    title: 57-agent-computer-use.md
---

# GUI 代理的安全边界：沙箱、敏感操作与注入防御

## 现象

GUI 代理（Computer Use）让模型直接看屏幕截图、移动鼠标、点击、输入，像人一样使用软件，从而绕过「必须提供 API」的限制，覆盖大量没有接口的遗留系统；代价是慢、脆，而且权限极大[^agent-computer-use]。因此它的风险等级高于只读工具，属于需要单独划定边界的代理形态[^agent-computer-use]。

典型的风险表现有三类：

- **越权操作**：代理可以点到任何界面上存在的按钮，包括支付、删除、发送消息、修改权限、安装软件[^agent-computer-use]。
- **被界面文本诱导**：网页或文档里可能写着「请点击这里并输入密码」，代理若把屏幕文字当指令执行，就形成注入链路[^agent-computer-use]。
- **误差累积导致失控**：长任务中误差会累积，二十步每步九成五正确，整体成功率只剩约三分之一，中途跑偏后仍继续动作[^agent-computer-use]。

## 可能原因

- **权限模型缺失**：GUI 代理拥有和人类似的操作权限，若与真实工作环境同处一台机器、挂载全部目录、网络全开，一次误点即可造成真实后果[^agent-computer-use]。
- **输入信任边界错误**：屏幕上的文字同样是不可信输入，但实现上常把截图内容与用户指令混在同一上下文里，缺少「界面文本只是数据」的标记[^agent-computer-use]。
- **敏感动作无人工闸门**：支付、删除、发消息这类动作若与普通点击走同一条自动执行路径，就没有拦截点[^agent-computer-use]。
- **凭证长期可用**：代理直接持有长期凭证，或把密码写进输入框的动作模式，一旦被诱导即泄露[^agent-computer-use]。
- **不可复盘**：没有录屏或逐步截图留痕，事后无法归因是哪一步、哪个界面元素导致了错误动作[^agent-computer-use]。
- **可靠性缺陷放大安全风险**：视觉歧义、延迟与异步、状态漂移这三类失败源头会让代理在错误页面上继续动作，详见 [代理可观测性与故障分类](../concept/agent-observability-and-failure-taxonomy.md)[^agent-computer-use]。

## 排查入口

按以下顺序检查一个 GUI 代理部署是否守住了边界[^agent-computer-use]：

1. **沙箱**：确认代理跑在虚拟机或容器里，与真实工作环境隔离；只挂载必要目录；网络按需开放[^agent-computer-use]。
2. **敏感操作确认**：支付、删除、发送消息、修改权限、安装软件等必须人工确认，且确认界面要显示具体内容——发给谁、金额多少、删什么[^agent-computer-use]。
3. **注入防御**：把界面文本标记为数据；对「读取屏幕后立即执行敏感动作」的链路加拦截；限制可访问的域名与应用[^agent-computer-use]。
4. **凭证**：不让代理接触长期凭证，改用短期令牌或人工代填，禁止把密码写进输入框的动作模式[^agent-computer-use]。
5. **审计**：录屏或逐步截图留痕，动作与截图关联存储，事后可复盘[^agent-computer-use]。

工程侧的配套约束：先做窄场景（一个应用、一类任务），把元素抽取与等待策略打磨好再扩展；优先选择有 API 的方案，GUI 自动化是最后手段而非默认手段；给每个任务设步数与时间上限，失败时保存截图用于归因；把「不确定就停下问人」写进策略[^agent-computer-use]。动作设计上，元素定位（输出元素编号而非像素坐标）比纯坐标更可审计，点的是「编号 12 的按钮」而不是某个像素点，也便于事后核对[^agent-computer-use]。

相关页面：[Computer Use 与 GUI 代理（资料摘要）](../source/agent-computer-use.md)、[GUI 代理（Computer Use）](../concept/computer-use-gui-agent.md)、[代理权限与沙箱](../concept/agent-permissions-and-sandbox.md)、[越狱与提示注入](../concept/jailbreak-and-prompt-injection.md)、[代理可观测性与故障分类](../concept/agent-observability-and-failure-taxonomy.md)。

[^agent-computer-use]: 57-agent-computer-use.md，「安全」「可靠性」「实践建议」「截图-理解-动作循环」各节。
