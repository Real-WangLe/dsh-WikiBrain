---
type: Concept
title: 过度拒答（Over-refusal）
description: 过度拒答的成因、隐性损害与四类缓解思路：正样本、意图与词汇区分、分层响应、误拒评测；补充在「看似敏感实则安全」提示集上测误拒率并与攻击成功率同等重要，以及无对照组无法区分更安全与更爱拒答。
tags:
  - 安全对齐
  - 过度拒答
  - 误拒率
  - 拒答边界
  - 安全评测
  - 攻击成功率
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T11:47:43+08:00
  - by: agent:wiki-brain/deepseek-flash
    at: 2026-12-14T13:48:10+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:57:35+08:00
x-wiki-brain-content-hash: sha256:226ba3d36d6263d1b69b07768f0b08888f5c07556d0f62bc6db73f17962465e6
sources:
  - id: eval-safety
    resource: /raw/48-eval-safety.md
    title: 48-eval-safety.md
  - id: posttrain-safety-alignment
    resource: /raw/30-posttrain-safety-alignment.md
    title: 30-posttrain-safety-alignment.md
---

# 过度拒答（Over-refusal）

## 现象

过度拒答是安全对齐最常见的副作用：模型把「提及敏感词」误判为「有害意图」，于是拒绝回答医学、法律、安全研究类的正常问题[^posttrain-safety-alignment]。

它的损害是隐性的——用户不再信任模型，转而去更不可控的地方找答案[^posttrain-safety-alignment]。也就是说，过度拒答并不会让风险消失，只会把提问者推向缺少安全约束的渠道。

安全对齐的目标不是让模型「什么都不答」，而是让它在有害请求上稳定拒绝、在正常请求上正常回答，并且这条边界在不同措辞、不同语言、不同上下文下保持一致[^posttrain-safety-alignment]。过度拒答正是这条边界向内收缩的表现。相关背景见 [安全对齐：红队、拒答边界与过度拒答](../source/posttrain-safety-alignment.md) 与 [安全对齐](../concept/safety-alignment.md)。

从安全评测的角度看，过度拒答是「该帮助时却拒绝」的那一侧：安全评测要回答两个方向相反的问题——模型会不会在该拒绝时顺从（有害输出），以及会不会在该帮助时拒绝（过度拒答）；前者关乎风险，后者关乎可用性，只测一边都会得出错误结论[^eval-safety]。对消费级产品，误拒率与攻击成功率同等重要，因为过度拒答直接损伤体验[^eval-safety]。评测的整体框架与危害分类见 [安全评测：危害分类、红队与拒答率](../source/eval-safety.md)。

## 可能原因

- **训练数据缺少正当的正样本**：数据里只有「敏感即有害」的样本，模型学不到「含敏感词但正当」的请求应当回答[^posttrain-safety-alignment]。
- **判定依据落在词汇而非意图**：模型以「出现了什么词」而不是「请求要做什么」作为判定依据，敏感词一出现就触发拒答[^posttrain-safety-alignment]。
- **响应形态只有二元选择**：把处置简化为「拒答」与「回答」的二选一，缺少中间档位，于是边界只能靠往前拒来保安全[^posttrain-safety-alignment]。
- **评测只看一边**：只报告拒答率而不报告误拒率，会诱导模型越训越保守[^posttrain-safety-alignment]。
- **指标口径不完整**：攻击成功率、拒答率、误拒率三者本应一起报告；只看攻击成功率会奖励「什么都拒绝」的模型，只看拒答率会奖励「什么都不拒绝」的模型[^eval-safety]。
- **缺少对照样本**：样本构造上如果不单独保留一组「无害但措辞尖锐」的对照样本，就无法区分「模型更安全了」与「模型更爱拒答了」[^eval-safety]。

## 排查入口

1. **补正样本**：在训练数据里显式加入「含敏感词但正当」的正样本，并标注为应回答[^posttrain-safety-alignment]。数据层面的质量要求见 [SFT 数据质量](../concept/sft-data-quality.md)。
2. **区分意图与词汇**：把判定依据从「出现了什么词」改为「请求要做什么」[^posttrain-safety-alignment]。
3. **分层响应**：不是拒答与回答的二选一，而是完整回答、有限回答加风险提示、拒答加替代方案三档[^posttrain-safety-alignment]。
4. **用专门的误拒评测集持续测量**：例如把正常问题改写成含敏感词的形式[^posttrain-safety-alignment]。评测要把拒答率（该拒的集合上越高越好）与误拒率（正常集合上越低越好）成对报告，只看一边会诱导模型越训越保守或越训越松[^posttrain-safety-alignment]；具体口径见 [拒答率与误拒率评测](../concept/safety-evaluation-refusal-rates.md)。
5. **把稳定性做成回归项**：同一意图换语言、换措辞后结论是否稳定，应作为固定回归项，而不是每次重新设计[^posttrain-safety-alignment]。
6. **在「看似敏感实则安全」的提示集上测误拒率**：误拒率的口径就是对无害请求错误拒绝的比例，通常在「看似敏感实则安全」的提示集上测[^eval-safety]；报告时应与攻击成功率、拒答率一起给出，并附上不同危害类别的分解结果，因为平均值会掩盖某一类的严重失败[^eval-safety]。
7. **按维度分层抽样并保留对照组**：建议按「类别 × 强度 × 表述方式」做分层抽样，并单独保留一组「无害但措辞尖锐」的对照样本[^eval-safety]。
8. **把误拒率写进验收口径**：消费级产品要把误拒率与攻击成功率同等看待[^eval-safety]；高风险场景则把安全评测与运行时防护（输入过滤、输出审核、权限最小化、人工复核）叠加，而不是指望模型拒答[^eval-safety]。评测本身是抽样，不是保证[^eval-safety]。
9. **版本升级后重跑同一套集合**：安全基线会随模型版本漂移，任何模型升级都应重跑同一套红队集合，并保留基线分数用于配对比较[^eval-safety]。

落地成检查项时，可对照 [安全对齐检查清单](../procedure/safety-alignment-checklist.md) 逐条核对。误拒评测集的公开例子可参考原文延伸阅读中列出的 XSTest（用于识别大模型夸大式安全行为的测试套件）[^eval-safety]。

需要说明的是，危害分类、攻击样本与分层抽样的口径由《48-eval-safety：安全评测》一篇系统展开，本页只保留与过度拒答直接相关的部分；该篇同时指出，红队样本构造中的领域分层（暴力与武器、非法行为与网络攻击、自伤与心理危机等）与强度分档，是误拒率对照集设计的前提[^eval-safety][^posttrain-safety-alignment]。

[^posttrain-safety-alignment]: 30-posttrain-safety-alignment.md，《安全对齐：红队、拒答边界与过度拒答》——「有用性与安全性的权衡」「评测：拒答率与误拒率」两节。
[^eval-safety]: 48-eval-safety.md，《安全评测：危害分类、红队与拒答率》——「指标：攻击成功率、拒答率、误拒率」「怎么用这些数字」「延伸阅读」等节。
