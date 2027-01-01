import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  reportReasons,
  reviewDimensionScales,
  termLabel,
  type ReviewContext,
  type ReviewDimensions,
  type ReviewScaleKey,
} from '../shared/community';
import { send } from './visitor';
import { closeDialog, openDialog, randomUuid } from './compat';
import { Icon } from './icons';

export function CommunityDialog({
  title,
  close,
  busy,
  children,
}: {
  title: string;
  close: () => void;
  busy: boolean;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    openDialog(dialog.current);
  }, []);
  return (
    <dialog
      className="review-dialog"
      ref={dialog}
      aria-label={title}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
      onClose={close}
    >
      <div className="dialog-heading">
        <h2>{title}</h2>
        <button
          className="icon-button"
          aria-label="关闭表单"
          disabled={busy}
          onClick={() => closeDialog(dialog.current, close)}
        >
          <Icon name="close" />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function ContextFields({
  value,
  change,
  disabled = false,
}: {
  value: Partial<ReviewContext>;
  change: (patch: Partial<ReviewContext>) => void;
  disabled?: boolean;
}) {
  const year = new Date().getFullYear();
  const normalizedTerm = value.term ? `${value.term.slice(0, 4)}-1` : '';
  const terms = Array.from({ length: 11 }, (_, offset) => `${year - offset}-1`);
  if (normalizedTerm && !terms.includes(normalizedTerm)) terms.unshift(normalizedTerm);
  return (
    <div className="context-fields">
      <label>
        任课教师（选填）
        <input
          value={value.teacherName ?? ''}
          maxLength={80}
          disabled={disabled}
          onChange={(event) => change({ teacherName: event.target.value || null })}
          placeholder="填写任课教师姓名"
        />
      </label>
      <label>
        年份（选填）
        <select
          value={normalizedTerm}
          disabled={disabled}
          onChange={(event) => change({ term: event.target.value || null })}
        >
          <option value="">不填写</option>
          {terms.map((term) => (
            <option key={term} value={term}>
              {termLabel(term)}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

export function ContextLine({ term, teacherName }: Partial<ReviewContext>) {
  return term || teacherName ? (
    <p className="fine-print">
      {[teacherName && `任课教师：${teacherName}`, term && termLabel(term)]
        .filter(Boolean)
        .join(' · ')}{' '}
      · 同学自述
    </p>
  ) : null;
}

export function DimensionFields({
  value,
  change,
  disabled = false,
}: {
  value: Partial<ReviewDimensions>;
  change: (patch: Partial<ReviewDimensions>) => void;
  disabled?: boolean;
}) {
  return (
    <div className="dimension-fields">
      {(Object.keys(reviewDimensionScales) as ReviewScaleKey[]).map((key) => {
        const { label, low, high } = reviewDimensionScales[key];
        const current = value[key] ?? null;
        return (
          <div className="dimension-row" key={key}>
            <span className="dimension-label">
              {label}
              <small>
                1 {low} — 5 {high}
              </small>
            </span>
            <div className="dimension-options" role="group" aria-label={`${label}（1 ${low} 到 5 ${high}，再次点击可取消）`}>
              {[1, 2, 3, 4, 5].map((score) => (
                <button
                  key={score}
                  type="button"
                  disabled={disabled}
                  aria-pressed={current === score}
                  onClick={() => change({ [key]: current === score ? null : score })}
                >
                  {score}
                </button>
              ))}
            </div>
          </div>
        );
      })}
      <div className="dimension-row">
        <span className="dimension-label">是否推荐</span>
        <div className="dimension-options" role="group" aria-label="是否推荐（再次点击可取消）">
          {(
            [
              [true, '推荐'],
              [false, '不太推荐'],
            ] as const
          ).map(([option, text]) => (
            <button
              key={text}
              type="button"
              disabled={disabled}
              aria-pressed={value.recommended === option}
              onClick={() =>
                change({ recommended: value.recommended === option ? null : option })
              }
            >
              {text}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function DimensionsLine({
  grading,
  difficulty,
  workload,
  recommended,
}: Partial<ReviewDimensions>) {
  const tags = [
    grading != null && `给分 ${grading}/5`,
    difficulty != null && `难度 ${difficulty}/5`,
    workload != null && `作业量 ${workload}/5`,
    recommended === true && '推荐这门课',
    recommended === false && '不太推荐',
  ].filter((item): item is string => Boolean(item));
  if (!tags.length) return null;
  return (
    <ul className="dimension-tags" aria-label="分项评分">
      {tags.map((tag) => (
        <li key={tag}>{tag}</li>
      ))}
    </ul>
  );
}

export function ReportButton({ endpoint }: { endpoint: string }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button className="text-button" ref={button} onClick={() => setOpen(true)}>
        举报
      </button>
      {open && (
        <ReportForm
          endpoint={endpoint}
          close={() => {
            setOpen(false);
            button.current?.focus();
          }}
        />
      )}
    </>
  );
}
function ReportForm({ endpoint, close }: { endpoint: string; close: () => void }) {
  const [reason, setReason] = useState<keyof typeof reportReasons>('inaccurate');
  const [details, setDetails] = useState('');
  const [message, setMessage] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const request = useRef(randomUuid());
  const lock = useRef(false);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage('');
    try {
      await send(endpoint, 'POST', { id: request.current, reason, details });
      setDone(true);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '提交失败，请原样重试。');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <CommunityDialog title="举报内容" busy={busy} close={close}>
      {done ? (
        <p role="status">
          举报已收到，维护者会查看。<button onClick={close}>完成</button>
        </p>
      ) : (
        <form onSubmit={(event) => void submit(event)}>
          <label>
            举报原因
            <select
              value={reason}
              disabled={busy}
              onChange={(event) => {
                setReason(event.target.value as keyof typeof reportReasons);
                request.current = randomUuid();
              }}
            >
              {Object.entries(reportReasons).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            补充说明（选填）
            <textarea
              value={details}
              maxLength={1000}
              rows={4}
              disabled={busy}
              onChange={(event) => {
                setDetails(event.target.value);
                request.current = randomUuid();
              }}
            />
          </label>
          <p className="fine-print">举报由维护者处理，同一访客对同一条内容的重复举报只记一次。</p>
          {message && (
            <p className="form-error" role="alert">
              {message}
            </p>
          )}
          <div className="form-actions">
            <button type="submit" className="primary-button" disabled={busy}>
              {busy ? '正在提交…' : '提交举报'}
            </button>
          </div>
        </form>
      )}
    </CommunityDialog>
  );
}
