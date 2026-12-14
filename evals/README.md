# 提示词评测（evals）

真实模型跑分（需要 `WIKI_BRAIN_EVAL_API_KEY`；脚本只检查是否存在，绝不打印，也不读任何凭据文件）：

```bash
WIKI_BRAIN_EVAL_API_KEY=... npm run eval                  # 五套全跑
WIKI_BRAIN_EVAL_API_KEY=... node --no-warnings evals/run.mjs --suite=ask,vision
node --no-warnings evals/run.mjs --mock             # 桩模型：只验证跑分器与断言接线
node --no-warnings evals/run.mjs --update-baseline  # 用本次结果重写 evals/baseline.json
```

- `WIKI_BRAIN_EVAL_MODEL`（默认 `deepseek/deepseek-v4.1-flash`）、`WIKI_BRAIN_EVAL_BASE_URL` 可覆盖模型 / 端点。
- 退出码：0 全通过；1 有 FAIL 或某套通过率比基线低 >5pp；2 缺 key / 套件名未知。结果写 `evals/out/<suite>.json`。
- 基线：每次对比 `evals/baseline.json`；改提示词或换模型后先人工确认，再 `--update-baseline` 刷新。**mock 基线无意义，不要提交**。
- `--mock` 下五套全绿只说明跑分器接线正确，不说明模型能力；真实结论看真实跑分。

## 五套断言

| 套件 | 断言 |
|---|---|
| ingest-plan | 3 份夹具 dry-run：计划 ID/目录合法、矛盾案例识别出指向 `procedure/sop-batch` 的冲突、数字都能在原文找到、links 只指向已存在/本批新建、至少 create 一页 `case/` |
| ingest-write | ①③ 完整写入：`validatePage` 通过、脚注有定义且 ID 在 sources、正文数字来自原文、链接可解析、冲突两边互相记录、index 无 drift、log 有 Ingest、manifest 有记录 |
| ask | 23 个用例：12 道基础题（4 正常 / 3 资料不足 / 3 矛盾 / 2 长页面）+ 解释/追问多轮 5 + 概括 1 + 显式 general 1 + 空库 4。正常题 `ok` + 每步引用都在 basis + ≤6 步；资料不足 `insufficient` + missing 非空；矛盾题 `conflict` + 两边 ID 都在 basis；长页面题引用预期页；解释/概括 `explanation` 非空（mock 下还要求 steps 为空）；概括 `byType` 逐 key 与 `bundle().stats.byType` 相等 |
| lint-deep | 快照 a（删掉两页冲突标注）→ 找得出冲突；快照 b（示例库原样、已标注）→ 不重复报告同一 topic（服从 `DEEP_LINT_PROMPT`） |
| vision | 5 张图：故障屏含 E0101、铭牌含 DEMO-GPU-200、接线图含端子号、模糊图说看不清且不编型号、无关图不出现错误码/型号 |

- 图片夹具：`node --no-warnings evals/fixtures/make-images.mjs`（幂等，缺失时 vision 套件自动生成）→ `evals/fixtures/images/`，需要 `puppeteer-core` + `/usr/bin/google-chrome`。
- 临时知识库：每套建在仓库内 `.tmp-test/eval-<suite>-*`，结束（含异常）时清理自己建的子目录；不改 `examples/sample-kb/`。
- 真实跑分量级：约 25–30 次模型调用、10–20 万 input tokens、1–3 万 output tokens、5–15 分钟（遇 429/5xx 退避重试会更久）。mock 约 8.7 万估算 tokens、3 秒（首跑含图片生成约 7 秒）。
- 单元测试：`node --test --no-warnings evals/llm-client.test.mjs`（假 fetch，覆盖 SSE / max-tokens / 429 / 图片 data URL / system 前置）与 `node --test --no-warnings evals/mock-llm.test.mjs`（桩的意图/verdict 优先级回归）。
