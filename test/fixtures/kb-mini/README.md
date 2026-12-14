# kb-mini 测试知识库

wiki-brain 知识层的测试夹具：一个最小但覆盖全部分支的合法 OKF bundle。
自建示例数据，所有数值均为示例值，不代表任何真实系统或厂商。

- 9 页，跨 6 种类型；2 个方向（`INFER` 推理、`BATCH` 批处理）；2 份 `raw/` 原始资料。
- `index.md` / `log.md` 是固定快照（历史夹具），不要手改。
- 页面的 `x-wiki-brain-content-hash` 已按算法盖好；只有 `concept/batch-backlog.md` 是**故意写错**的。
- 判定"现在"统一取 `--now 2026-12-09T00:00:00+08:00`。

## 预期信任结果

| 页面 | 类型 | 方向 | 预期 lamp | 预期 tier | 预期 label | 触发点 |
|---|---|---|---|---|---|---|
| `source/serving-notes` | Source | INFER | green | human-reviewed | 已复核 | 人工复核有效（哈希对、未过期、复核晚于生成） |
| `source/batch-notes` | Source | BATCH | yellow | unverified | 复核已失效 | 复核（11-01）早于最近生成（12-01） |
| `entity/paged-kv` | Entity | INFER | yellow | unverified | 未复核 | 无任何复核记录；含一条死链 |
| `concept/kv-cache-full` | Concept | INFER | yellow | machine-confirmed | 机器复核 | `verified.by = agent:…` |
| `concept/batch-backlog` | Concept | BATCH | yellow | unverified | 正文被手工修改 | 内容哈希与记录不符（故意写错） |
| `procedure/sop-oom` | Procedure | INFER | red | human-reviewed | 有矛盾 | 冲突对 A；人工复核仍然有效，所以 tier 为 human-reviewed |
| `case/incident-2026-0101` | Case | BATCH | red | unverified | 有矛盾 | 冲突对 B；`sources[].resource` 指向 `source/serving-notes` 产生 source 边 |
| `procedure/sop-backlog` | Procedure | BATCH | yellow | unverified | 已过期 | `stale_after: 2026-06-01` 早于 now |
| `overview/batch-start` | Overview | BATCH | yellow | unverified | 未复核 | 孤页：没有任何入链/出链 |

## 预期边（13 条，去重后）

链接边（12）：

```
source/serving-notes      -> entity/paged-kv        (link)
source/serving-notes      -> concept/kv-cache-full  (link)
source/batch-notes        -> procedure/sop-backlog  (link)
entity/paged-kv           -> concept/kv-cache-full  (link)   # ../procedure/infer-missing.md 是死链，不产生边
concept/kv-cache-full     -> procedure/sop-oom      (link)
procedure/sop-oom         -> case/incident-2026-0101 (link)
procedure/sop-oom         -> entity/paged-kv        (link)
case/incident-2026-0101   -> procedure/sop-oom      (link)
procedure/sop-backlog     -> case/incident-2026-0101 (link)
procedure/sop-backlog     -> concept/batch-backlog  (link)
procedure/sop-backlog     -> source/batch-notes     (link)
concept/batch-backlog     -> procedure/sop-backlog  (link)
```

来源边（1，`sources[].resource` 指向 bundle 内页面）：

```
case/incident-2026-0101   -> source/serving-notes   (source)
```

`overview/batch-start` 没有任何边，因此在 lint 里应报 `orphan`。

## 预期统计（`scanBundle(root, { now: '2026-12-09T00:00:00+08:00' })`）

```json
{
  "pages": 9,
  "edges": 13,
  "sources": 2,
  "byType": { "Source": 2, "Entity": 1, "Concept": 2, "Procedure": 2, "Case": 1, "Overview": 1 },
  "byLamp": { "green": 1, "yellow": 6, "red": 2 },
  "conflicts": 1,
  "stale": 1,
  "hashMismatch": 1,
  "verified": 2,
  "unverified": 7,
  "scaleLimit": 500,
  "scaleWarning": false
}
```

说明：`verified` 统计 `tier === 'human-reviewed'` 的页面，所以红色的 `procedure/sop-oom`
（人工复核有效但存在冲突）也计入 `verified`；`unverified` = 其余 7 页。
`problems` 应为空（`index.md` 刚由工具重算，没有 `index-drift`）。

## 复跑方式

```bash
# 夹具是固定快照：时间戳与哈希都已写入页面 frontmatter，无需重新生成
```

第二次运行应输出 `新增 0 个文件，变更 0 个文件`，并提示 `哈希不符保留 1 页`
（`concept/batch-backlog.md` 的错哈希是故意保留的证据，stamp 不会自动修正）。
