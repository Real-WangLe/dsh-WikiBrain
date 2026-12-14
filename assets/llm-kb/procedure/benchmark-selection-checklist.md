---
type: Procedure
title: 基准选型与分数比较检查清单：看题面、看口径、看版本
description: 比较基准分数前依次确认题面是否与任务同构、评测口径是否一致、版本与发布时间关系，并检查污染信号与样本量/置信区间；补充判断竞技场榜单是否可引用的四问：匿名、随机顺序、去重反刷票、误差范围。
tags:
  - 评测基准
  - 选型
  - 检查清单
  - 刷榜识别
  - 评测污染
  - 竞技场
  - Elo
  - pass@k
  - 置信区间
  - 方差
status: stable
generated:
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:14:44+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:16:37+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:20:11+08:00
  - by: agent:wiki-brain/deepseek-v4.1-flash
    at: 2026-12-14T12:21:36+08:00
verified:
  by: human:reviewer
  at: 2026-12-14T13:59:04+08:00
x-wiki-brain-content-hash: sha256:dd3de96d492a91de3f08d398a46397173f86fc2364e9ff0ad505c5920d6c67de
sources:
  - id: eval-passk-variance
    resource: /raw/45-eval-passk-variance.md
    title: 45-eval-passk-variance.md
  - id: eval-arena-elo
    resource: /raw/44-eval-arena-elo.md
    title: 44-eval-arena-elo.md
  - id: eval-contamination
    resource: /raw/42-eval-contamination.md
    title: 42-eval-contamination.md
  - id: eval-benchmarks
    resource: /raw/41-eval-benchmarks.md
    title: 41-eval-benchmarks.md
---

# 基准选型与分数比较检查清单：看题面、看口径、看版本

# 适用条件

- 需要在多个候选模型之间比较公开基准分数，或判断某模型宣称的「刷新 SOTA」是否可信时使用。
- 需要决定某个公开基准能否作为选型、采购依据时使用。
- 需要引用竞技场（arena）类偏好榜单作为决策依据时使用；这类榜单的读法与题目型基准不同，见步骤 10[^eval-arena-elo]。
- 需要比较 pass@k 类指标、或判断两个模型的分数差是否显著时使用，见步骤 13–15[^eval-passk-variance]。
- 前提认知：基准只采样了能力的一个切面，不同类型的基准测的东西差别很大，因此分数必须先对齐口径才可比较[^eval-benchmarks]。
- 原文未给出适用于哪些具体模型、具体基准数量或行业范围的限制。

# 步骤

1. **看题面**：随机抽十来题读一遍，判断它测的题型是否与你的任务同构[^eval-benchmarks]。题型归属可对照 [评测基准分类](../concept/eval-benchmark-taxonomy.md) 判断（知识类、推理与竞赛数学、代码与工程等）。
2. **看口径**：确认是 zero-shot 还是 few-shot、是否允许工具与检索、是 pass@1 还是多次采样投票、答案抽取规则是什么[^eval-benchmarks]。若报告的是 pass@k，还必须写清 n、k、温度、top-p 与是否去重[^eval-passk-variance]。
3. **看版本**：确认是原始集还是 Verified/Pro 等变体，以及基准发布时间与模型训练截止时间的关系[^eval-benchmarks]；版本与污染的关系见 [基准去污染](../concept/benchmark-decontamination.md)。
4. **查污染信号**：优先选择有时间切分或动态生成的基准；对同一模型在多个基准上的表现做一致性检查，若某基准显著高于同类基准，先怀疑污染[^eval-contamination]。污染的三条来源（预训练语料、后训练数据、公开答案）与检测手段（n-gram 重叠、向量近似、扰动变体、只给题面补全答案）见 [评测污染：来源、检测与缓解](../source/eval-contamination.md)。
5. **三点都对齐后再比较分数**，否则只是在比较评测配置[^eval-benchmarks]。
6. **查评测透明度**：看评测是否公开了提示模板、采样参数、判分脚本与原始输出，缺任何一项都应打折看待[^eval-benchmarks]。常见刷榜手段与识别方法见 [基准饱和与刷榜](../concept/benchmark-saturation-and-gaming.md)。
7. **做相关性检查**：把你在自建用例上的排名与公开基准排名并排比较；如果两者顺序差异很大，说明基准与你的任务不同构，那它只能用来排除明显短板，不能用来挑冠军[^eval-benchmarks]。
8. **定位用途**：先用公开基准排除明显不合格的候选，再用几十到上百条自建真实用例做终选[^eval-benchmarks]。错位来源见 [基准与业务映射](../concept/benchmark-to-business-mapping.md)。
9. **自建评测集时同步做防污染设计**：控制知悉范围、题库与答案分离存储、记录题目版本与抽样种子、定期用扰动变体做「防作弊体检」[^eval-contamination]；逐项做法见 [内部评测防污染清单](./internal-eval-contamination-checklist.md)。
10. **竞技场榜单另按四问核验**：投票是匿名的吗？顺序是随机的吗？有去重与反刷票吗？分数带误差范围吗？四个都能答「是」，才值得写进决策材料；任何一个含糊，都只能当作风向标[^eval-arena-elo]。
11. **读竞技场榜单的顺序**：先看投票总量与时间窗，再看是否有风格控制与置信区间，最后看题目是否覆盖你的场景[^eval-arena-elo]。
12. **判断竞技场是否适用**：若业务是结构化抽取、长文档问答或工具调用，竞技场排名几乎没有参考价值，因为它测的是闲聊偏好；反过来，对面向消费者的写作助手类产品，它是最贴近真实满意度的公开信号之一[^eval-arena-elo]。
13. **对齐 pass@k 的口径**：pass@k 随 k 单调递增，不同论文报出的数字只有在 k 相同时才可比；跨论文比较前先对齐 n、k、温度与判分口径，对不齐就不要比[^eval-passk-variance]。估计方法与成本权衡见 [pass@k 估计](../concept/pass-at-k-estimation.md)。
14. **看样本量与区间**：只给一个百分比、不给题目数量与重复次数的榜单，误差可能大到足以覆盖整个排名差异；比例型指标用 Wilson 区间，成对比较按题计算差值或用 bootstrap 重采样题目，判断「B 比 A 好」的门槛是配对差的置信区间不含 0，而不是分数更高[^eval-passk-variance]。方法细节见 [评测方差与置信区间](../concept/eval-variance-confidence-intervals.md)。
15. **按报告实践核对**：固定随机种子并写明；对关键结论至少用三个不同种子重复，报告均值与区间而不是单次最优；公开逐题原始结果（题目 ID、采样次数、通过数）；同时给出 pass@1 与 pass@k 并说明 k 的选择理由[^eval-passk-variance]。

# 注意

- **同名不同版本不可直接比较**：MMLU 与 MMLU-Pro（选项更多、需要多步推理）以及医学、法律、金融等领域版本，属于同一名字下的不同版本[^eval-benchmarks]。
- **提示格式极其敏感**：GPQA、AIME、MATH 这类基准，是否要求思维链、是否只抽取最终答案、允许多少次采样，都会显著改变分数[^eval-benchmarks]。
- **饱和信号**：当头部模型之间的差距缩到几个百分点、不同实验室报告的分数又互相交叉时，基准的区分度基本消失，排名的意义退化为「是否合格」[^eval-benchmarks]。
- **刷榜手段**：针对题面格式调提示、在训练中混入同分布数据、挑选对自己有利的采样口径、只报告最优子集[^eval-benchmarks]。
- **污染是不均匀的**：越流行、越早发布、越容易被抓取的基准污染越重，越小众、越新的基准相对干净，因此会出现「新基准上差距变小、旧基准上差距很大」的现象，这本身就是信号[^eval-contamination]。
- **规模相关的污染信号**：同一基准对小模型可能完全没见过，对大模型却可能已进入其训练语料，「大模型提升幅度异常大」本身也可能是污染信号[^eval-contamination]。
- **格式泄漏也算污染**：模型没有记住答案，但见过大量该基准的题面模板，能靠格式线索和选项分布猜对[^eval-contamination]。
- **分开看自报与复现**：把厂商自报分数与第三方复现结果分开看[^eval-contamination]。
- **与业务的三处错位**：任务分布不同（基准题面短、边界清晰，业务输入长而脏）、评价标准不同（基准有唯一答案，业务常是「可接受」）、失败代价不同（基准错一题扣一分，业务错一次可能不可用）[^eval-benchmarks]。
- **心态设定**：把「基准分数」当作筛选条件而不是优化目标，团队就不会为了排名去牺牲真实体验[^eval-benchmarks]。
- **k 越大数字越好看**：pass@k 衡量的是探索能力上限，产品体验更接近 pass@1 或「前 k 次里用户会用哪一次」；把 pass@100 的高分当作产品可用性证据是常见误用，实际用户往往只重试一两次[^eval-passk-variance]。
- **低温度下去重会高估探索能力**：同一题多次采样若高度相似，k 次机会的实际信息量远小于 k，此时 pass@k 会高估探索能力[^eval-passk-variance]。
- **单次评测的方差来源**：样本量（几十道题的标准误可达几个百分点，几百道题才降到 1–2 个百分点量级）、采样温度（温度越高 pass@1 方差越大，贪心解码方差小但会低估生成能力）、题目难度分布（过难与过易都不提供信息，方差主要来自中间难度的题）、判分器（单元测试是否充分、答案抽取是否鲁棒）[^eval-passk-variance]。
- **配对与聚类**：忽略配对会高估不确定性，忽略题目层面的聚类则会低估不确定性；多模型、多基准同时比较时还要考虑多重比较，否则总会有偶然的「显著」[^eval-passk-variance]。
- **宁可引用透明的宽区间**：宁可引用一个区间较宽但方法透明的结果，也不要引用一个精度假象的漂亮数字[^eval-passk-variance]。
- **竞技场分数是相对位置**：它来自匿名成对比较的聚合，是「被投票时的相对位置」，不是绝对能力；偏好本身受呈现方式影响[^eval-arena-elo]。
- **Elo 与 Bradley-Terry 要说明用哪种**：Elo 是增量式更新，依赖更新顺序与 K 因子，结果不是唯一的；BT 是全局最大似然拟合，对数据利用更充分，也能给出标准误。实践中两者排名高度相关，BT 更适合离线分析、Elo 更适合实时展示；报告时应说明用哪种、是否加了正则或先验[^eval-arena-elo]。两种方法的原理见 [竞技场 Elo 与 Bradley-Terry 排名](../concept/arena-elo-ranking.md)。
- **比较图要连通**：若两个模型之间几乎没有直接对局，分数差完全靠传递推断，误差会被放大；分数相近但从未对局的模型，名次先后不应过度解读[^eval-arena-elo]。
- **看区间而不是名次**：成对比较的有效样本量远小于投票数，常见做法是用 bootstrap 重采样计算置信区间并报告分数差是否显著；区间大幅重叠时，「第三名」与「第五名」没有实际差别。榜单应看趋势与分档，而不是执着于名次[^eval-arena-elo]。
- **新模型进入会改变旧分数**：新模型带来新的比较对，会同时抬升或压低旧模型的分数[^eval-arena-elo]。
- **跨时间段比较只是近似**：半年前的投票集中在上一代模型上，把它们与今天的新模型放在同一张榜里，本质上是在跨分布比较，分数只能近似可比[^eval-arena-elo]。
- **长度是最强混杂因素**：更长的回答普遍更受欢迎，常见处理是拟合长度效应项后在控制长度下比较，或直接按长度分层；格式控制要求两个回答受相同排版约束，或在展示层统一渲染；强制二选一会放大微小差异，允许「差不多」更接近真实满意度；更严格的做法是双盲、随机顺序、并对评委做质量加权[^eval-arena-elo]。
- **竞技场的偏差来源**：自选样本（投票者偏好不等于你的用户群）、提示分布偏日常与创意写作、展示效应（Markdown 渲染、加粗、表格、表情、开头客套话）、平局处理、投票噪声与刷票[^eval-arena-elo]。详见 [竞技场偏好偏差](../concept/arena-preference-biases.md)。
- 本清单的题目型基准部分出处与完整背景见 [主流评测基准](../source/eval-benchmarks.md)；竞技场部分见 [竞技场与 Elo/Bradley-Terry 排名](../source/eval-arena-elo.md)；pass@k 与方差部分见 [pass@k、方差与置信区间](../source/eval-passk-variance.md)。

[^eval-benchmarks]: 41-eval-benchmarks.md，《主流评测基准：MMLU、GPQA、AIME、SWE-bench 等》「使用建议：看题面、看口径、看版本」「基准饱和与『刷榜』」「与真实业务的映射有限」「知识类：MMLU 及其变体」「推理与竞赛数学：GPQA、AIME、MATH」各节。
[^eval-contamination]: 42-eval-contamination.md，《评测污染：来源、检测与缓解》「污染从哪里来」「检测：从字面到语义」「缓解：让题目没机会被记住」「对排名的影响与解读」「内部评测的防污染清单」各节。
[^eval-arena-elo]: 44-eval-arena-elo.md，《竞技场与 Elo/Bradley-Terry 排名》「从成对比较到分数」「匿名投票带来的偏差」「置信区间与排名稳定性」「风格控制与去偏」「怎么读一个竞技场榜单」各节。
[^eval-passk-variance]: 45-eval-passk-variance.md，《pass@k、方差与置信区间》「pass@k 的无偏估计与成本」「k 的选择：能力上限还是可用性」「单次评测的方差来自哪里」「置信区间与显著性」「报告实践」各节。
