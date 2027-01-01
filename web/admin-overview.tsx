import { maxBucketTotalBytes, formatFileSize } from '../shared/community';
import { useState } from 'react';
import type { AdminOverview } from '../shared/admin';
import { useData } from './use-data';
import { AdminFailure } from './admin-api';

const pageLabels: Record<string, string> = {
  catalog: '课程广场',
  course: '课程详情',
  teacher_catalog: '教师目录',
  teacher: '教师详情',
  guide: '反馈',
};
export function AdminOverviewPanel({ relogin }: { relogin: () => void }) {
  const [days, setDays] = useState('7');
  const { data, error, status, retry } = useData<AdminOverview>(`/api/admin/overview?days=${days}`);
  const peak = Math.max(1, ...(data?.daily.map((row) => row.views) ?? []));
  return (
    <section>
      <div className="admin-toolbar">
        <h2>流量与内容概况</h2>
        <label>
          统计范围{' '}
          <select value={days} onChange={(event) => setDays(event.target.value)}>
            <option value="7">近7天</option>
            <option value="30">近30天</option>
          </select>
        </label>
        <button onClick={retry}>刷新</button>
      </div>
      {error ? (
        <AdminFailure {...{ error, status, retry, relogin }} />
      ) : !data ? (
        <p role="status">正在加载统计…</p>
      ) : (
        <>
          <dl className="admin-metrics">
            {[
              ['今日已记录浏览量', data.todayViews],
              ['期间已记录浏览量', data.views],
              ['待审资料', data.content.pendingSupplements],
              ['待审评价', data.content.pendingReviews],
              ['未处理举报', data.content.openReports],
              ['未处理反馈', data.content.openFeedback],
              ['公开课程', data.content.courses],
              ['公开评价', data.content.reviews],
            ].map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <p className="fine-print">
            按北京时间自然日统计页面浏览量（PV）；
            {data.firstDay
              ? `现存记录始于${data.firstDay}。`
              : '尚无流量记录，统计从本版本上线开始。'}{' '}
            浏览量不代表独立人数，浏览器拦截或网络失败可能漏记。
            当前主要记录课程详情与反馈页，课程广场的静态搜索、筛选和翻页不参与上报；教师页面分布为历史记录。
          </p>
          <StoragePanel storage={data.storage} />
          <div className="admin-columns">
            <section>
              <h3>每日浏览量</h3>
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>日期</th>
                    <th>浏览量</th>
                  </tr>
                </thead>
                <tbody>
                  {data.daily.map((row) => (
                    <tr key={row.day}>
                      <th scope="row">{row.day}</th>
                      <td>
                        <span
                          className="admin-traffic-bar"
                          style={{
                            width: `${(100 * row.views) / peak}%`,
                          }}
                          aria-hidden="true"
                        />
                        {data.firstDay && row.day >= data.firstDay ? row.views : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            <section>
              <h3>热门课程</h3>
              {data.popularCourses.length ? (
                <ol className="admin-ranked">
                  {data.popularCourses.map((row) => (
                    <li key={row.id}>
                      <a href={`#/courses/${row.id}`}>{row.name}</a>
                      <span>{row.views} 次</span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="fine-print">所选期间暂无课程详情访问。</p>
              )}
              <h3>页面分布</h3>
              <ul className="admin-ranked">
                {data.pages.map((row) => (
                  <li key={row.page}>
                    <span>{pageLabels[row.page] ?? row.page}</span>
                    <span>{row.views} 次</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </>
      )}
    </section>
  );
}

function StoragePanel({ storage }: { storage: AdminOverview['storage'] }) {
  const percent = 100 * storage.bytes / maxBucketTotalBytes;
  const size = (bytes: number) => bytes >= 1024 ** 3
    ? (bytes / 1024 ** 3).toFixed(2) + ' GiB' : formatFileSize(bytes);
  const time = (iso: string | null) => iso
    ? new Date(iso).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
    : '暂无记录';
  const stale = Date.now() - Date.parse(storage.started ?? storage.enabled_at) > 36 * 3600000;
  const interrupted = storage.started && !storage.finished;
  const recentError = storage.last_error &&
    (!storage.last_success || storage.last_error > storage.last_success);
  return (
    <section className="storage-panel" aria-labelledby="storage-title">
      <div className="admin-toolbar">
        <h3 id="storage-title">附件存储与清理</h3>
        <strong>{size(storage.bytes)} / {size(maxBucketTotalBytes)} · {percent.toFixed(1)}%</strong>
      </div>
      <progress aria-label="附件容量占用" max={maxBucketTotalBytes} value={storage.bytes} />
      {(percent >= 90 || storage.failed > 0 || recentError || stale || storage.drift_count > 0) && (
        <div role="alert" className="storage-warning">
          {percent >= 90 && <p>容量已达上限的 90% 或以上，请核对剩余空间。</p>}
          {stale && <p>超过 36 小时未执行清理，请检查定时任务。</p>}
          {(storage.failed > 0 || recentError) && <p>存储任务出现异常，请检查 Worker 日志。未删除的附件仍计入容量。</p>}
          {storage.drift_count > 0 && <p>有 {storage.drift_count} 个对象超出登记大小，差额 {size(storage.drift_bytes)} 已计入容量，请核对。</p>}
        </div>
      )}
      <dl className="admin-metrics">
        {[
          ['剩余容量', size(Math.max(0, maxBucketTotalBytes - storage.bytes))],
          ['今日完成上传', size(storage.uploaded)],
          ['上次清理成功', storage.removed],
          ['上次清理失败', storage.failed],
          ['上次清理后积压', storage.backlog],
          ['累计异常计数', storage.errors],
        ].map(([name, value]) => (
          <div key={name}><dt>{name}</dt><dd>{value}</dd></div>
        ))}
      </dl>
      {storage.capacity.length > 0 && (
        <details>
          <summary>近七天容量记录</summary>
          <table className="admin-table">
            <thead><tr><th>日期</th><th>清理后占用</th><th>使用率</th></tr></thead>
            <tbody>{storage.capacity.map(row => (
              <tr key={row.day}>
                <th scope="row">{row.day}</th>
                <td>{size(row.bytes)}</td>
                <td>{(row.bytes * 100 / maxBucketTotalBytes).toFixed(1)}%</td>
              </tr>
            ))}</tbody>
          </table>
        </details>
      )}
      <p className="fine-print">
        {interrupted && '本次任务尚未完成。'}
        最近成功时间（北京）{time(storage.last_success)} · 最近异常 {time(storage.last_error)}。
        已用容量包含上传预留、待删除文件和已发现的对账差额。
      </p>
    </section>
  );
}
