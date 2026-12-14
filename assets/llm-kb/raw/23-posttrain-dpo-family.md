# DPO 及其变体：IPO、KTO、ORPO、SimPO

直接偏好优化（Direct Preference Optimization, DPO）把「先训奖励模型、再用强化学习优化」的两段式流程，改写成一个直接的分类式损失：只用一个策略模型和一个冻结的参考模型，在成对偏好数据上做类似「让更优回答的相对概率上升」的训练。它把 RLHF 的工程复杂度大幅压低，因此成为开源社区最常用的偏好对齐方法；代价是它本质上是离线方法，对数据分布和超参同样敏感。

## DPO 在做什么

给定同一提示下的偏好对，记为更优回答与较差回答，DPO 的损失鼓励策略提高前者的相对对数概率、压低后者，同时用参考模型的对数概率差做基线。关键点是「相对参考模型的差值」而不是绝对概率，这让它隐式地表达了一个奖励：β 乘以策略与参考模型对数概率之比的对数。β 控制偏离参考模型的强度，作用类似 PPO 里的 KL 系数。

与 PPO 相比，DPO 不需要奖励模型、不需要在线采样、不需要价值模型，一个训练循环就能跑完；但它也失去了在线探索能力，只能从固定数据集里学。

## 偏好数据的构造与噪声

数据质量决定上限。常见来源是人工标注的成对比较、强模型互评，以及「拒绝采样后取优与劣」自动构造。需要注意：

- 差异要有意义：两条回答质量接近时，标注本身接近随机，强行训练只会注入噪声。
- 位置与长度偏置：如果更优回答系统性更长或总是排在前面，模型会学到「长」和「先出现」这两个伪特征。
- 一致性检查：同一对数据多次标注结果不一致时，应降权或剔除。
- 分布要贴近部署场景：只在数学题上做偏好对齐，通用对话不会变好。

## 主要变体各自解决什么

- IPO（Identity Preference Optimization）：指出偏好数据接近无噪声的极端情况下，DPO 会过度拟合，把两个回答的概率差推得过大。IPO 改成对「偏好概率」做回归式目标，缓解过拟合。
- KTO（Kahneman-Tversky Optimization）：只要求单条回答的「好/坏」二元标签，不需要成对比较，大幅降低采集成本，并借鉴前景理论对收益与损失做非对称加权。
- ORPO（Odds Ratio Preference Optimization）：把 SFT 与偏好对齐合成一步，在 SFT 损失之外加一个几率比惩罚项，省掉参考模型，适合从基座模型直接做单阶段对齐。
- SimPO（Simple Preference Optimization）：去掉参考模型，改用序列平均对数似然作为隐式奖励，并加一个目标奖励间隔的边际项，训练更省显存，也缓解长度偏置。

这些变体的共同方向是「更少组件、更少显存、更稳」，但在强约束任务上是否优于调好的 PPO 或 GRPO，仍取决于数据与任务，公开结论并不统一。

## DPO 的局限

- 离线：训练信号全部来自固定数据集，策略更新后产生的新分布不会被采样修正，容易出现分布偏移。
- 长度偏置：多项分析指出 DPO 倾向生成更长的回答，需要显式的长度归一化或长度控制。
- 对 β 与学习率敏感：β 过小则过度优化、输出退化，过大则几乎不更新。
- 缺少可复用奖励：无法像奖励模型那样单独拿出来做 Best-of-N 打分或数据过滤。

## 实践建议

先做数据体检：长度分布、优劣评分差、去重、位置平衡。再用小模型跑 β 扫描（常见量级在 0.01 到 0.5 之间），观察训练奖励差与生成质量是否同向。最后用「与参考模型的平均 KL」和「回答长度」做护栏指标：一旦 KL 暴涨而人工评估没变好，基本就是过拟合信号。

## 延伸阅读

- Direct Preference Optimization: Your Language Model is Secretly a Reward Model
- A General Theoretical Paradigm to Understand Learning from Human Preferences（IPO）
- KTO: Model Alignment as Prospect Theoretic Optimization
- ORPO: Monolithic Preference Optimization without Reference Model
- SimPO: Simple Preference Optimization with a Reference-Free Reward
