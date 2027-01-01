# 项目维护与架构

## 从请求找到代码

浏览器通过 Hash 路由切换页面。Vite 生成的静态资源和同源 API 由同一个 Cloudflare Worker 项目提供。`wrangler.jsonc` 配置资源目录、D1、R2、配额服务和定时任务。

| 场景 | 前端入口 | 服务端与共享逻辑 |
| --- | --- | --- |
| 页面与导航 | `web/main.tsx`、`web/routing.ts` | `src/index.ts` 挂载 API、错误处理和定时任务 |
| 课程广场 | `web/catalog.tsx`、`web/catalog-search.tsx`、`web/catalog-filters.tsx`、`web/course-card.tsx` | `shared/course-directory.ts` 建索引，`shared/course-search.ts` 匹配，`src/course-catalog.ts` 提供动态接口 |
| 课程详情 | `web/detail.tsx`、`web/course-relations.tsx` | `web/directory-data.ts` 复用目录，公选课规则见 `src/elective-guidance.ts` |
| 评价和回复 | `web/reviews.tsx`、`web/review-form.tsx`、`web/review-interactions.tsx` | `src/review-queries.ts` 读取，`src/reviews.ts` 写入，`src/review-interactions.ts` 处理互动 |
| 课程资料 | `web/course-supplements.tsx`、`web/supplement-form.tsx`、`web/supplement-upload.ts` | `src/course-supplements.ts` 管理投稿和清单，`src/attachments/` 管理文件 |
| 反馈与举报 | `web/feedback.tsx`、`web/community-forms.tsx` | `src/feedback.ts` 处理站内反馈，`src/content-reports.ts` 处理内容举报 |
| 后台审核 | `web/admin*.tsx` | `src/admin*.ts` 管理权限和查询，`src/moderation.ts` 维护审核事务与操作日志 |

## 数据流与兼容性

- 生产目录来自 `data/course-data/public-directory.json`。列表、关联课程和详情共享一次加载及解析。本地 `npm run dev` 使用 `local-d1` 模式，避免将示例数据库的编号与生产快照混用。
- `src/community.ts` 在评价、反馈和投稿路由之前读取匿名身份并设置响应缓存策略。管理端使用独立认证。教师页面和收藏页的旧链接回到课程广场，教师 API 与历史记录保留。`#/guide` 与 `#/feedback` 都显示反馈页，PV 沿用数据库中的 `guide` 分类。
- 评价、回复和投票的变更通过 D1 触发器更新缓存版本。匿名列表与评分汇总先查版本，边缘缓存按版本区分。个性化数据不写入公共缓存。配额预扣见 `src/quota-guard.ts`，实际读取补记见 `src/read-meter.ts`。
- `shared/community.ts` 定义分页、评价与附件响应、文件格式和大小限制。数据库行转换留在 Worker，文件选择、草稿和提交进度留在浏览器。
- `web/style.css` 按层叠顺序导入 `web/styles/`。反馈样式随页面加载，后台样式由后台入口加载。

## 附件状态

`src/attachments/routes.ts` 负责文件路由与访问权限。`validation.ts` 校验文件，`upload.ts` 处理输入流，`reservation.ts` 在单次写入中预留容量。R2 写入成功后，文件和投稿状态在同一批 D1 操作中更新。清单齐全后投稿才进入审核。

`records.ts` 控制对外字段，`download.ts` 在鉴权后处理分段下载。`maintenance.ts` 负责失败补偿、清理和对账。具体操作见[附件维护说明](attachment-lifecycle.md)。

## 修改约定

- 页面入口只负责装配。新业务放入对应模块；公共函数只提取已有且含义相同的重复逻辑。
- 列表附加资料只读取当前页；默认/名称排序先分页再读取评分和来源年份，评分/评价数排序须先计算排名再分页。专业方案按课程ID集合读取，并保留版本、学分与必选修差异。详情页的资料和评价独立加载，切页时取消旧请求。
- 写入超时表示结果未确认，原样重试须保留提交编号；资料草稿按课程保存在当前标签页，成功后清除，存储不可用时仍可提交。草稿只保存用户输入，归属和合法性由服务端检查。
- SQL表名来自固定代码配置，外部值全部参数绑定。课程隐藏状态要覆盖搜索、详情、评价和互动入口。
- ID允许负数演示资料，零和不安全整数无效；真实课程导入保留正编号。匿名Cookie与写入限制继续由服务端验证。
- 公选课事实、当期开课与模块认定分别存储。结论绑定专业/方案版本和官方来源；缺少依据保留未知，专项班单独核对。
- 本人评价由已验证匿名访客判定，UUID不能作为归属凭证；同访客同对象唯一约束覆盖所有状态。评分查询和互动入口须同时检查公开状态及未撤回。资料补充与官方记录分开，管理操作保留理由、版本检查和原子日志。
- 已应用的迁移只追加新文件。业务测试使用临时D1（`persist: false`），新增用例复用`tests/helpers/database.mjs`；数据库约束测试继续保留自己的SQLite夹具。
- `.editorconfig`约定UTF-8、LF、两空格缩进；Python四空格。TypeScript启用严格检查、未使用声明及参数检查。
- 前端更新后重新构建并重启Wrangler，使静态资源索引与构建一致。浏览器验收使用现有隔离预览数据库；演示数据保持明确标记。
- 配置、凭据、生成类型、依赖、构建产物、原始大附件与临时缓存按现有忽略规则管理。线上迁移和发布按README单独执行。

## 本地验证

使用 Node.js 24。在仓库根目录执行 `npm run check` 和 `npm run test:e2e`。前者执行类型检查、Node 测试、前端构建及 Worker 打包预检，后者使用两个本地端口验证不同构建模式。测试按文件顺序向临时 D1 批量应用迁移，并使用临时 R2。

仅做代码重构时不执行线上迁移或发布。历史发布和回退记录见[部署记录](deployment-20261012.md)。涉及权限的变化还需核对[后台说明](admin.md)与[审核代理范围](agent-moderation.md)。
