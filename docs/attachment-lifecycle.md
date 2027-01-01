# 附件与评价缓存迁移 0021–0024

## 发布顺序

1. 发布前核对目标 D1 和 R2 的绑定，备份 D1，记录桶实际用量。若实际容量接近 8 GiB 或有未登记对象，先暂停上传直至完成核对。避免在旧清理任务执行期间切换版本。
2. 按顺序应用 `0021_attachment_lifecycle.sql`、`0022_attachment_submission.sql`、`0023_review_cache_versions.sql` 和 `0024_attachment_monitor.sql`，再发布新 Worker。已有记录默认是 `ready`，无需搬迁 R2 文件。避免新旧上传及清理逻辑并行运行。
3. 检查上传、审核、撤回和同编号重试。公开与私有附件响应都应有 `Cache-Control: no-store`。旧响应可能在客户端继续缓存到原有效期结束，最长一天。
4. 观察定时任务及下方查询。每天清理后按键名扫描最多 500 个对象，游标由非空回到空表示一轮结束。对象较少时一次即可完成，需结合任务成功日志判断。首次扫描未覆盖的历史差额尚未计入限额。

## 只读核查

```sql
SELECT storage_state, count(*) AS files, sum(size_bytes) AS bytes, min(created_at) AS oldest
FROM course_supplement_files GROUP BY storage_state;

SELECT bytes AS reserved_bytes FROM attachment_usage WHERE id=1;
SELECT last_key FROM attachment_scan;
SELECT count(*) AS discrepancies, coalesce(sum(extra_bytes), 0) AS extra
FROM attachment_storage_drift;

SELECT coalesce((SELECT sum(size_bytes) FROM course_supplement_files), 0)
     + coalesce((SELECT sum(extra_bytes) FROM attachment_storage_drift), 0) AS accounted_bytes;
```

- `uploading` 在写入 R2 前预留容量，对外不可见。中断超过 24 小时的记录进入每日清理队列。
- `ready` 仍受审核、撤回、删除和访问权限约束。拒绝或隐藏从当前审核日志时间起算，缺失日志时仅凭拒绝状态不清理。撤回和单独删除按各自时间计算。超过七天且被清理任务认领后不能靠恢复投稿找回文件。
- `deleting` 对外不可见。每天最多处理 400 条，每批最多 100 条，R2 删除确认后才释放容量。反复失败时检查 Worker 日志中的 `Attachment cleanup deferred`。
- 对账只记录 R2 超出 D1 的字节，未知对象不自动删除。核查 `attachment_storage_drift` 中的键及备份，确认归属后单独处理。后续扫描自动更新差额。

## 投稿、计数与缓存

- 新版表单在创建或修改资料时用 `fileIds` 声明本次需要上传的文件。最后一份就绪后，同一批数据库写入将 `expected_files` 置空，投稿进入审核队列。中断时可直接重试，关闭后从“我提交的资料”修改并重新选择缺失的文件。旧客户端未声明清单时仍按单次提交处理。
- 容量从 `attachment_usage` 读取。触发器随附件和对账差额更新，正常情况下上方的 `reserved_bytes` 和 `accounted_bytes` 相等。只有核查时才需要全表汇总。
- 评价、回复、投票的实际变更会在同一事务中更新版本号。匿名列表与评分汇总按版本读边缘缓存，每次先进行一次 D1 索引查询。旧缓存按原有时限过期，浏览器端不缓存评分汇总。
- 本地运行 `npm run test:e2e` 验证两种构建模式。测试使用临时 D1 和 R2，端口由 `playwright.config.mjs` 自动选择。在没有默认路径 Chrome 的环境中先运行 `npx playwright install chromium`。

## 存储运行状态

管理后台的“概况”显示实时预留容量、北京时间当天登记且已完成的附件大小，以及最近一次任务的清理和对账结果。每天保存一次清理后容量，保留 30 天，展示最近七天。首次执行前没有历史点。积压量包含失败后等待重试的附件。

容量使用率达到 90%、定时任务超过 36 小时没有启动、清理失败或存在未登记差额时，后台显示告警。告警不发送邮件。累计异常按删除失败涉及的文件次数及整轮异常次数统计，同一文件重试失败会再次计数。清理只在 R2 确认后释放预留。首次对账前仍需核对历史占用。

大于 64 KiB 且长度已知的 PDF、Office 文档和 ZIP 在 Workers 上分块写入 R2，同步计算 SHA-256。图片先在内存检查元数据，未知长度的请求在 15 MiB 上限内缓冲。下载在原权限检查之后支持单段 Range 请求，跨多段请求返回完整文件。

## 本地验收

`npm run test:e2e` 使用两种编译产物。本地模式使用临时 D1 示例课测试投稿、审核和后台。生产模式加载静态快照，测试普通排序、评分排序、分页、目录重试及分包加载失败。两种模式的接口均连接临时数据库，不读取线上记录。仅验证生产目录时运行 `npm run test:e2e -- --grep "静态目录|生产目录|目录下载"`。

## 回退

保留迁移和附件数据。旧 Worker 不识别上传中和待删除状态，直接回退可能暴露未完成附件或再次提前清理。优先修复后重新发布。如必须回退，先停止上传和定时清理，确认没有未完成状态，保留附件访问及清理保护。
