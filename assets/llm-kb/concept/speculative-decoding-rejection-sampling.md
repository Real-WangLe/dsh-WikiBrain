---
type: Concept
title: 投机解码的拒绝采样与无偏性
description: 以 min(1,p/q) 接受草稿 token、拒绝时从 max(0,p−q) 残差分布重采样，使输出分布严格等于目标模型；top-k/top-p 与温度缩放会破坏无偏性。
tags:
  - 投机解码
  - 拒绝采样
  - 无偏性
  - 采样策略
  - 推理加速
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:57:06+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:58:26+08:00
x-wiki-brain-content-hash: sha256:f1328a398a4b76fc7dfe00709ae6f0fb50abefa24d422e0eca3041842c0320f8
sources:
  - id: spec-decoding
    resource: /raw/33-infer-speculative-decoding.md
    title: 33-infer-speculative-decoding.md
---

# 投机解码的拒绝采样与无偏性

## 现象

投机解码每轮由草稿模型 q 自回归生成 γ 个候选 token，目标模型 p 对这 γ 个位置做一次前向得到各位置的 p 分布，然后从左到右逐个判定接受，遇到第一个拒绝就停；被接受的前缀作为输出，再从修正分布补采一个 token[^spec-decoding]。

判定规则是拒绝采样：对草稿给出的 token x，以 min(1, p(x)/q(x)) 的概率接受；一旦拒绝，就从残差分布中重新采样，权重为 max(0, p−q) 并归一化[^spec-decoding]。

这样得到的样本严格服从 p，即输出分布与目标模型单独解码完全一致；这条性质是投机解码能用于生产的前提，也是它区别于「猜测后校验」这类启发式加速的地方[^spec-decoding]。

无偏性被破坏时的表现是：输出分布发生改变，等于换了一个模型——加速比看起来还在，但生成质量与目标模型不再等价[^spec-decoding]。

## 可能原因

- 直接采用「猜中就收、猜错就重来」的做法，跳过拒绝与残差重采样，会改变输出分布[^spec-decoding]。
- 在流程里加上贪心截断、top-k 截断或温度缩放，无偏性就需要重新推导；很多实现的隐性 bug 就在这里[^spec-decoding]。
- top-k 与 top-p 采样会破坏无偏性，若要保留必须相应修正采样过程；不少实现干脆限制在温度采样或贪心模式下使用[^spec-decoding]。
- 与量化叠加时草稿和目标未采用一致的精度策略，会导致接受率异常下降，是混合精度部署里很隐蔽的一类问题[^spec-decoding]。
- 被拒绝 token 对应的 KV 未丢弃或回滚、块表未截断到接受长度，后续 attention 会读到脏数据[^spec-decoding]。

## 排查入口

1. 先确认采样路径：是否启用了 top-k / top-p / 贪心截断，是否与拒绝采样规则混用；若混用，需按修正后的采样过程重新推导无偏性[^spec-decoding]。
2. 核对接受判定的实现是否严格为 min(1, p(x)/q(x))，拒绝分支是否从归一化的 max(0, p−q) 残差分布重采样[^spec-decoding]。
3. 检查草稿与目标的精度策略是否一致，排除量化叠加导致的接受率异常[^spec-decoding]。
4. 检查 KV 回滚与块表截断是否按接受长度执行[^spec-decoding]。
5. 收益侧同时看接受率与批大小：加速比大致为「平均接受长度 ÷ (1 + 草稿的相对成本)」，理论上限是每轮 1 + γ 个 token，实际通常落在每轮两到四个；batch 增大后算力饱和，收益递减甚至可能为负[^spec-decoding]。

相关页面：[投机解码](../concept/speculative-decoding.md)、[投机解码的草稿架构](../concept/speculative-decoding-draft-architectures.md)。

[^spec-decoding]: 33-infer-speculative-decoding.md，「基本流程」「正确性：为什么必须拒绝采样」「工程注意」「收益条件」各节
