import { useRef, useState } from 'react';
import {
  actionLabels,
  statusLabels,
  type AdminItem,
  type AdminQueue,
  type ModerationKind,
} from '../shared/admin';
import { reportReasons, supplementKinds } from '../shared/community';
import { useData } from './use-data';
import { AdminFailure, AdminRequestError, adminRequest } from './admin-api';
import { ContextLine, DimensionsLine } from './community-forms';
import { SupplementFilesList, SupplementMetaTags } from './supplement-files-list';
import { PageNumber } from './ui';
import { randomUuid } from './compat';

export function AdminContent({ kind, relogin }: { kind: ModerationKind; relogin: () => void }) {
  const isQueue = kind === 'report' || kind === 'feedback';
  const [status, setStatus] = useState(isQueue ? 'open' : 'pending'),
    [offset, setOffset] = useState(0),
    [input, setInput] = useState(''),
    [q, setQ] = useState('');
  const query = new URLSearchParams({ kind, status, offset: String(offset), q });
  const result = useData<AdminQueue>(`/api/admin/content?${query}`);
  const statuses = isQueue ? ['open', 'resolved', 'dismissed'] : ['pending', 'published', 'rejected'];
  return (
    <section>
      <div className="admin-toolbar">
        <label>
          状态{' '}
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setOffset(0);
            }}
          >
            {['all', ...statuses].map((value) => (
              <option key={value} value={value}>
                {value === 'all' ? '全部状态' : statusLabels[value]}
              </option>
            ))}
          </select>
        </label>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setQ(input.trim());
            setOffset(0);
          }}
        >
          <input
            aria-label="搜索管理内容"
            value={input}
            maxLength={100}
            onChange={(event) => setInput(event.target.value)}
            placeholder={kind === 'feedback' ? '相关课程或反馈内容' : '课程名或内容'}
          />
          <button>搜索</button>
        </form>
        <button onClick={result.retry}>刷新</button>
      </div>
      {result.error ? (
        <AdminFailure
          error={result.error}
          status={result.status}
          retry={result.retry}
          relogin={relogin}
        />
      ) : !result.data ? (
        <p role="status">正在加载内容…</p>
      ) : (
        <>
          <p className="fine-print">共 {result.data.total} 条记录</p>
          {!result.data.items.length && <p>暂无符合条件的记录。</p>}
          <ul className="admin-items">
            {result.data.items.map((item) => (
              <AdminContentItem
                key={`${item.id}:${item.revision}`}
                item={item}
                changed={result.retry}
                relogin={relogin}
              />
            ))}
          </ul>
          <nav className="pagination" aria-label="管理内容分页">
            <button disabled={!offset} onClick={() => setOffset(offset - 20)}>
              上一页
            </button>
            <PageNumber
              offset={offset}
              limit={20}
              total={result.data.total}
              hasMore={result.data.hasMore}
            />
            <button disabled={!result.data.hasMore} onClick={() => setOffset(offset + 20)}>
              下一页
            </button>
          </nav>
        </>
      )}
    </section>
  );
}
const defaultActionReasons: Record<keyof typeof actionLabels, string> = {
  approve: '后台通过审核',
  reject: '后台不通过',
  hide: '后台隐藏',
  restore: '后台恢复公开',
  resolve: '后台标记已处理',
  dismiss: '后台不采纳',
};

const primaryActions = new Set<keyof typeof actionLabels>(['approve', 'restore', 'resolve']);

function visibleActions(item: AdminItem): (keyof typeof actionLabels)[] {
  const allowed = new Set(item.actions);
  const preferred: (keyof typeof actionLabels)[] =
    item.status === 'pending'
      ? allowed.has('reject')
        ? ['approve', 'reject']
        : ['approve', 'hide']
      : item.status === 'published'
        ? ['hide']
        : item.status === 'rejected'
          ? ['restore']
          : item.status === 'open'
            ? ['resolve', 'dismiss']
            : item.status === 'resolved'
              ? ['dismiss']
              : item.status === 'dismissed'
                ? ['resolve']
                : item.actions;
  return preferred.filter((action) => allowed.has(action));
}

function AdminContentItem({
  item,
  changed,
  relogin,
}: {
  item: AdminItem;
  changed: () => void;
  relogin: () => void;
}) {
  const [expanded, setExpanded] = useState(false),
    [reason, setReason] = useState(''),
    [busyAction, setBusyAction] = useState<string | null>(null),
    [error, setError] = useState(''),
    [status, setStatus] = useState<number>();
  const lastAttempt = useRef<{ key: string; requestId: string } | null>(null),
    lock = useRef(false);
  const actions = visibleActions(item);
  async function runAction(action: keyof typeof actionLabels) {
    if (lock.current) return;
    const finalReason = reason.trim() || defaultActionReasons[action];
    const key = `${action}\0${finalReason}`;
    if (lastAttempt.current?.key !== key) {
      lastAttempt.current = { key, requestId: randomUuid() };
    }
    lock.current = true;
    setBusyAction(action);
    setError('');
    setStatus(undefined);
    try {
      await adminRequest('moderate', {
        kind: item.kind,
        id: item.id,
        action,
        revision: item.revision,
        reason: finalReason,
        requestId: lastAttempt.current.requestId,
      });
      changed();
    } catch (cause) {
      setStatus(cause instanceof AdminRequestError ? cause.status : undefined);
      setError(
        cause instanceof AdminRequestError
          ? cause.message
          : '处理结果未确认，请原样重试或刷新核对。',
      );
    } finally {
      lock.current = false;
      setBusyAction(null);
    }
  }
  return (
    <li>
      <div className="admin-item-heading">
        <strong>
          {item.kind === 'report'
            ? (reportReasons[item.reason as keyof typeof reportReasons] ?? '举报')
            : item.kind === 'feedback'
              ? (item.name || '站内反馈')
              : (item.name ?? '内容记录')}
        </strong>
        <span>
          {item.withdrawn_at ? '作者已撤回' : (statusLabels[item.status] ?? item.status)} · 版本{' '}
          {item.revision}
        </span>
      </div>
      <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString('zh-CN')}</time>
      <ContextLine {...item} />
      {item.supplementKind && <p>{supplementKinds[item.supplementKind]}</p>}
      <SupplementMetaTags examKind={item.examKind} hasAnswer={item.hasAnswer} />
      {item.rating !== undefined && <p>评分：{item.rating} / 5</p>}
      <DimensionsLine {...item} />
      <p className="review-body">{item.body || '未补充说明'}</p>
      <SupplementFilesList
        files={item.files}
        fileHref={(file, download) => `/api/admin/files/${file.id}${download ? '?download=1' : ''}`}
      />
      {item.sourceUrl && (
        <p>
          <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer">
            提供的来源 ↗
          </a>
        </p>
      )}
      {item.resourceKind && item.resourceId && (
        <a href={`#/${item.resourceKind}/${item.resourceId}`}>查看公开页面</a>
      )}
      {item.kind === 'report' && item.target_kind && item.target_id && (
        <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
          <summary>查看被举报内容</summary>
          {expanded && (
            <ReportTarget kind={item.target_kind} id={item.target_id} relogin={relogin} />
          )}
        </details>
      )}
      {actions.length > 0 && (
        <div
          className="admin-action-form"
          role="group"
          aria-label={
            item.kind === 'report'
              ? '处理举报'
              : item.kind === 'feedback'
                ? '处理站内反馈'
                : '处理原内容'
          }
        >
          <div className="admin-action-buttons">
            {actions.map((value) => (
              <button
                key={value}
                type="button"
                className={primaryActions.has(value) ? 'primary-button' : 'secondary-button'}
                disabled={!!busyAction}
                onClick={() => void runAction(value)}
              >
                {busyAction === value ? '正在处理…' : actionLabels[value]}
              </button>
            ))}
          </div>
          <input
            className="admin-reason-input"
            aria-label="处理备注（选填）"
            disabled={!!busyAction}
            maxLength={500}
            value={reason}
            onChange={(event) => {
              setReason(event.target.value);
              setError('');
              setStatus(undefined);
            }}
            placeholder="备注（选填，留空可直接点击操作）"
          />
        </div>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}{' '}
          <button onClick={status === 401 ? relogin : changed}>
            {status === 401 ? '重新登录' : '刷新核对'}
          </button>
        </p>
      )}
    </li>
  );
}
function ReportTarget({
  kind,
  id,
  relogin,
}: {
  kind: ModerationKind;
  id: string;
  relogin: () => void;
}) {
  const { data, error, status, retry } = useData<{ item: AdminItem }>(
    `/api/admin/content/${kind}/${id}`,
  );
  return error ? (
    <AdminFailure {...{ error, status, retry, relogin }} />
  ) : !data ? (
    <p role="status">正在读取原内容…</p>
  ) : (
    <div>
      <p className="fine-print">可在此核对并处理原内容，再选择举报处理结果。</p>
      <ul className="admin-items">
        <AdminContentItem
          key={`${data.item.id}:${data.item.revision}`}
          item={data.item}
          changed={retry}
          relogin={relogin}
        />
      </ul>
    </div>
  );
}
