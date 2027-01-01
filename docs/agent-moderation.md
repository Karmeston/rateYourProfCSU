# Agent 自动审核接入说明（面向 dot 等定时代理）

本文档说明如何让外部自动代理（如 dot）以**最小权限**接入 `rateyourclass.site` 后台，仅负责：
1. **课程资料与附件审核**（核验是否确为相关课程资料、是否与已有资料重复）；
2. **前台站内反馈分拣**（识别垃圾/无效信息，归纳课程缺失或纠错反馈提交给维护者）。

自动代理**无权**读取或操作课程评价、回复、举报、运行统计与操作日志，所有动作均记录为 `actor = 'agent'`，可在 `#/admin` 操作日志中复盘。

---

## 1. 配置独立密钥（只需操作一次）

生成一个 ≥ 32 字符的随机密钥并写入 Worker Secret（独立于网页后台口令，可随时轮换或删除）：

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
node --env-file-if-exists=.env.deploy --require ./scripts/cloudflare-network.cjs ./node_modules/wrangler/bin/wrangler.js secret put ADMIN_AGENT_TOKEN
```

所有请求携带请求头：

```http
Authorization: Bearer <ADMIN_AGENT_TOKEN>
```

写入接口（`POST /api/admin/moderate`）需额外携带 `Content-Type: application/json`。

---

## 2. 可用接口清单

基地址：`https://rateyourclass.site`

| 方法与路径 | 用途 | 权限范围 |
| --- | --- | --- |
| `GET /api/admin/overview` | 读取待办数（重点看 `content.pendingSupplements`、`content.openFeedback`） | 只读 |
| `GET /api/admin/content?kind=supplement&status=pending` | 分页拉取待审课程资料（附带 `resourceId` 课程 ID 与附件列表含 `sha256`） | 仅 `supplement` / `feedback` |
| `GET /api/admin/content?kind=supplement&status=published&courseId=<课程ID>` | 拉取**同一课程已公开资料**，用于精确/内容查重 | 仅 `supplement` |
| `GET /api/admin/content?kind=feedback&status=open` | 拉取未处理的站内反馈 | 仅 `supplement` / `feedback` |
| `GET /api/admin/content/:kind/:id` | 查看单条资料或反馈详情（含最新 `revision`） | 仅 `supplement` / `feedback` |
| `GET /api/admin/files/:fileId` | 下载附件原文（PDF/图片/Office/ZIP）供多模态核验 | 只读 |
| `POST /api/admin/moderate` | 提交审核结果（乐观锁 `revision` + 幂等 `requestId` UUID） | 仅 `supplement: approve\|reject` 与 `feedback: resolve\|dismiss` |

提交审核请求体示例：

```json
{
  "kind": "supplement",
  "id": "<item.id>",
  "action": "approve",
  "revision": 0,
  "reason": "[dot] 核对附件为高等数学期末试卷PDF，清晰且与同课程已有资料无重复",
  "requestId": "<每次新操作生成一个 UUID v4，网络超时原样重试>"
}
```

---

## 3. 推荐巡检流程与审核红线

### 步骤 0：空跑早退
先调 `GET /api/admin/overview`：若 `content.pendingSupplements === 0 && content.openFeedback === 0`，直接结束本轮巡检。

### 步骤 1：课程资料与附件审核（`kind=supplement`）
对每条 `status=pending` 的资料：
1. **同课程查重**：用 `item.resourceId` 请求 `GET /api/admin/content?kind=supplement&status=published&courseId=<resourceId>`：
   - **精确重复**：若待审附件的 `sha256` 已存在于同课程已公开资料中，且无实质新增文件 → 直接 `reject`，理由写明重复的已有资料编号/文件名。
   - **内容高度重复**：若文件名/学期/题型明显一致，下载对比确认内容几乎完全相同且新文件清晰度未提升 → `reject` 并说明原因。
2. **相关性与内容抽查**：通过 `GET /api/admin/files/:fileId` 读取附件（PDF/图片抽查前几页）：
   - **直接 `approve`**：确为对应课程的试卷、回忆题、复习笔记、作业/实验参考等学习资料，内容清晰可读，无广告、无关图或个人隐私（如带姓名学号的答题纸/身份证/联系方式）。
   - **直接 `reject`**：明显广告、空白/损坏文件、与课程完全无关的内容、或包含明显个人隐私信息。
   - **保持 `pending` 并汇报人工**：大体积 ZIP/加密压缩包无法核验、真伪难辨或存在边界争议时，不要强行通过或拒绝，汇总条目 ID 与原因通知维护者。

### 步骤 2：站内反馈处理（`kind=feedback`）
对每条 `status=open` 的反馈：
- **垃圾/乱码/无意义测试**：直接 `dismiss`，理由简述为无效反馈。
- **可明确核实或重复的常见反馈**（例如用户问的课程其实已在目录中、或此前已处理过）：必要时 `resolve` 并写明核对结果，或在汇总中提醒维护者。
- **课程缺失、培养方案不一致、站点 Bug、功能建议**：**不要擅自关闭**，保持 `open`，将整理好的摘要（反馈 ID、涉及课程/页面、核心诉求）推送给维护者决策；待维护者修复后再标记 `resolve`。
