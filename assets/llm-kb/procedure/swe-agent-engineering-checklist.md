---
type: Procedure
title: 软件工程 Agent 工程实践检查清单：分支、权限与评审
description: 把软件工程 Agent 接入真实仓库前的检查清单：分支或独立工作树隔离、一任务一目的的最小改动、改动前快照可回滚、默认只读探查与写操作显式授权、产出按普通 PR 走评审与 CI、保留完整轨迹。
tags:
  - 软件工程 Agent
  - 工程实践
  - 权限
  - 代码评审
  - 检查清单
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:43:46+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:56+08:00
x-wiki-brain-content-hash: sha256:54015adbd5c07fb7bef5bdc5efb4315b6dd1c2c3cb16ecde6318103da2f871de
sources:
  - id: agent-swe
    resource: /raw/58-agent-swe.md
    title: 58-agent-swe.md
---

# 软件工程 Agent 工程实践检查清单：分支、权限与评审

# 适用条件

- 准备把软件工程 Agent 接入真实代码仓库时使用；这类系统要在仓库里完成「定位问题、改代码、跑测试、交付补丁」的完整任务[^agent-swe]。
- 建议先做「只读诊断」类任务（定位缺陷、解释报错、写复现步骤）建立信任，再放开写权限[^agent-swe]。
- 仓库理解与补丁流程的整体背景见 [软件工程 Agent：仓库级任务与 SWE-bench](../source/agent-swe.md)。

# 步骤

1. **分支隔离**：每个任务一个分支或独立工作树，绝不在主干上直接改[^agent-swe]。
2. **最小改动**：一个任务一个目的，提交说明写清为什么改[^agent-swe]。
3. **可回滚**：改动前打快照，失败就丢弃分支，不留半成品[^agent-swe]。
4. **权限收敛**：默认只读探查，写操作与推送需要显式授权，不接触生产凭证[^agent-swe]；权限与沙箱的具体做法见 [Agent 权限与沙箱](../concept/agent-permissions-and-sandbox.md)。
5. **人工评审**：Agent 产出按普通 PR 对待，走同样的评审与 CI[^agent-swe]。
6. **可观测**：保留完整轨迹（读了哪些文件、跑了哪些命令、失败了几次），便于复盘与改进[^agent-swe]；轨迹字段与失败归类见 [Agent 可观测性与失败分类](../concept/agent-observability-and-failure-taxonomy.md)。
7. **先复现再动手**：先跑失败用例，确认自己看到的就是要修的问题，再进入定位与修改[^agent-swe]。
8. **按「复现、定位、最小修改、验证、回归」推进**：跑目标测试确认通过，跑相关测试确认没有破坏，有条件再跑更大范围[^agent-swe]；验证环节的判据见 [补丁验证](../concept/swe-patch-verification.md)。
9. **提交前自审 diff**：检查调试残留、临时打印、无关格式化[^agent-swe]。
10. **检查测试文件本身是否被改动**：测试通过不等于修对了，可能只是绕过了断言、放宽了期望，或者让测试变成空跑[^agent-swe]。
11. **固定评测环境**：评测时固定环境镜像与测试命令，否则分数没有可比性[^agent-swe]；评测设置与污染问题见 [SWE-bench 类评测](../concept/swe-bench-evaluation.md)。

# 注意

- 跳过「复现」这一步是常见错误来源[^agent-swe]。
- 测试失败时要读完整报错，判断是改错位置还是改错方式；同时限制迭代次数，避免在错误方向上反复微调[^agent-swe]。
- 大范围重构会引入无关风险，也让评审无法判断，因此「改一个地方能解决就不要改三个」[^agent-swe]。
- 把「跑过测试」当成最低门槛而非完成标志——真实仓库里还有风格、兼容性、文档与评审意见[^agent-swe]。
- 大仓库远超上下文窗口，理解靠「检索、定位、验证」而不是通读；让 Agent 维护一份探查笔记（已确认的事实、可疑位置、待验证假设），压缩上下文时这份笔记要保留[^agent-swe]。

[^agent-swe]: 58-agent-swe.md，《软件工程 Agent：仓库级任务与 SWE-bench》「仓库理解」「补丁生成与验证」「工程实践」「实践建议」各节。
