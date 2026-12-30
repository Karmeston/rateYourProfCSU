import { useRef, useState } from 'react';
import { supplementKinds, type OwnSupplement, type SupplementPage } from '../shared/community';
import { ContextLine, ReportButton } from './community-forms';
import { useData } from './use-data';
import { SupplementForm } from './supplement-form';
import { OwnSupplementActions } from './own-supplement-actions';
import { SupplementFilesList, SupplementMetaTags } from './supplement-files-list';

export function CourseSupplements({ id }: { id: string }) {
  const endpoint = `/api/courses/${id}/supplements`;
  const [offset, setOffset] = useState(0),
    [mineOffset, setMineOffset] = useState(0),
    [writing, setWriting] = useState(false),
    [editing, setEditing] = useState<OwnSupplement | null>(null),
    [mineOpen, setMineOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  const { data, error, retry } = useData<SupplementPage>(
    `${endpoint}?offset=${offset}&mineOffset=${mineOffset}`,
  );
  return (
    <section className="course-supplements" aria-labelledby="supplements-heading">
      <div className="supplements-heading">
        <div>
          <h2 id="supplements-heading">往年试题与学习资料</h2>
          <p className="fine-print">
            支持上传往年试卷（PDF / 图片 / Word / PPT / ZIP，单文件 ≤ 15 MB）或分享资料链接，审核后公开。
          </p>
        </div>
        <button
          className="secondary-button"
          ref={button}
          onClick={() => {
            setEditing(null);
            returnFocus.current = button.current;
            setWriting(true);
          }}
        >
          上传试卷 / 分享资料
        </button>
      </div>
      {!data && !error && <p className="fine-print" role="status">正在加载学习资料…</p>}
      {error && (
        <p role="alert" className="form-error">
          {error}{' '}
          <button className="text-button" onClick={retry}>
            重试
          </button>
        </p>
      )}
      {data && !data.supplements.length && (
        <p className="fine-print">暂无已审核的往年试卷或学习资料，欢迎上传你手中的试卷或笔记。</p>
      )}
      {!!data?.supplements.length && (
        <ul className="supplement-list">
          {data.supplements.map((row) => (
            <li key={row.id}>
              <strong>{supplementKinds[row.kind]} · 同学分享</strong>
              <SupplementMetaTags examKind={row.examKind} hasAnswer={row.hasAnswer} />
              <ContextLine {...row} />
              <p className="review-body">{row.body}</p>
              <SupplementFilesList
                files={row.files}
                fileHref={(file, download) =>
                  `${endpoint}/${row.id}/files/${file.id}${download ? '?download=1' : ''}`
                }
              />
              <div className="supplement-item-footer">
                {row.sourceUrl && (
                  <a href={row.sourceUrl} target="_blank" rel="noopener noreferrer">
                    {row.kind === 'materials' ? '打开外部资料链接 ↗' : '查看提供的来源 ↗'}
                  </a>
                )}
                <ReportButton endpoint={`${endpoint}/${row.id}/reports`} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {(offset > 0 || data?.hasMore) && (
        <nav className="pagination" aria-label="补充资料分页">
          <button disabled={!offset} onClick={() => setOffset(offset - 20)}>
            上一页
          </button>
          <button disabled={!data?.hasMore} onClick={() => setOffset(offset + 20)}>
            下一页
          </button>
        </nav>
      )}
      <details
        className="own-supplements"
        open={mineOpen}
        onToggle={(event) => {
          if (event.target === event.currentTarget) setMineOpen(event.currentTarget.open);
        }}
        hidden={!data?.mine.length && mineOffset === 0}
      >
        <summary>我提交的资料（{data?.mine.length ?? 0}）</summary>
        <ul className="supplement-list">
          {data?.mine.map((row) => (
            <OwnSupplementActions
              key={`${row.id}:${row.revision}`}
              endpoint={endpoint}
              supplement={row}
              changed={retry}
              edit={(origin) => {
                setEditing(row);
                returnFocus.current = origin;
                setWriting(true);
              }}
            />
          ))}
        </ul>
        {(mineOffset > 0 || data?.hasMoreMine) && (
          <nav className="pagination" aria-label="我的补充资料分页">
            <button disabled={!mineOffset} onClick={() => setMineOffset(mineOffset - 20)}>
              上一页
            </button>
            <button disabled={!data?.hasMoreMine} onClick={() => setMineOffset(mineOffset + 20)}>
              下一页
            </button>
          </nav>
        )}
      </details>
      {writing && (
        <SupplementForm
          endpoint={endpoint}
          own={editing}
          close={() => {
            setWriting(false);
            // Restore focus after React removes the dialog and the browser finishes closing it.
            requestAnimationFrame(() => {
              const origin = returnFocus.current?.isConnected
                ? returnFocus.current
                : button.current;
              origin?.focus();
            });
          }}
          received={() => {
            // Refresh replaces the edited row. Return to the stable submission button after saving.
            returnFocus.current = button.current;
            if (!editing) {
              setMineOffset(0);
              setMineOpen(true);
            }
            retry();
          }}
        />
      )}
    </section>
  );
}
