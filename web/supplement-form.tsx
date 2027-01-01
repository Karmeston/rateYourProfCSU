import { useEffect, useRef, useState } from 'react';
import {
  examKinds,
  formatFileSize,
  maxSupplementFilesCount,
  maxSupplementTotalBytes,
  supplementFileAccept,
  supplementKinds,
  type ExamKind,
  type OwnSupplement,
  type SupplementFile,
} from '../shared/community';
import { CommunityDialog, ContextFields } from './community-forms';
import { readSupplementDraft, type SupplementDraft } from './supplement-draft';
import { prepareUploadFile, validateSelectedFile } from './file-prepare';
import { SupplementFilesList } from './supplement-files-list';
import { removeFile, send, uploadFile } from './visitor';

type PendingFile = { id: string; file: File };

export function SupplementForm({
  endpoint,
  close,
  received,
  own = null,
}: {
  endpoint: string;
  close: () => void;
  received: () => void;
  own?: OwnSupplement | null;
}) {
  const storageKey = `csu-supplement-draft:${endpoint}${own ? `:${own.id}:${own.revision}` : ''}`;
  const [draft, setDraft] = useState<SupplementDraft>(() => {
    const empty: SupplementDraft = {
      id: own?.id ?? crypto.randomUUID(),
      kind: own?.kind ?? 'materials',
      body: own?.body ?? '',
      sourceUrl: own?.sourceUrl ?? '',
      term: own?.term ?? null,
      teacherName: own?.teacherName ?? null,
      examKind: own?.examKind ?? null,
      hasAnswer: own?.hasAnswer ?? null,
    };
    try {
      const saved = readSupplementDraft(sessionStorage.getItem(storageKey));
      return saved && (!own || saved.id === own.id) ? saved : empty;
    } catch {
      return empty;
    }
  });
  const [existingFiles, setExistingFiles] = useState<SupplementFile[]>(own?.files ?? []);
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([]);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [savedRecordId, setSavedRecordId] = useState<string | null>(null);
  const [progress, setProgress] = useState('');
  const [extraOpen, setExtraOpen] = useState(
    () =>
      draft.kind !== 'materials' ||
      !!draft.examKind ||
      draft.hasAnswer === true ||
      !!draft.sourceUrl ||
      !!draft.term ||
      !!draft.teacherName,
  );
  const [busy, setBusy] = useState(false),
    [done, setDone] = useState(false),
    [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
    };
  }, []);
  useEffect(() => {
    try {
      if (
        done ||
        (!draft.body &&
          !draft.sourceUrl &&
          !draft.term &&
          !draft.teacherName &&
          !draft.examKind &&
          draft.hasAnswer == null)
      )
        sessionStorage.removeItem(storageKey);
      else sessionStorage.setItem(storageKey, JSON.stringify(draft));
    } catch {
      /* Storage unavailable; submission still works without draft persistence. */
    }
  }, [draft, storageKey, done]);
  function update(patch: Partial<Omit<SupplementDraft, 'id'>>) {
    // Keep the submission ID through retries and reopening; edits create a new submission.
    setDraft((current) => ({ ...current, ...patch, id: own?.id ?? savedRecordId ?? crypto.randomUUID() }));
    setError('');
  }
  function addFiles(fileList: FileList | null) {
    if (!fileList?.length) return;
    const incoming = Array.from(fileList);
    const totalCount = existingFiles.length + pendingFiles.length + incoming.length;
    if (totalCount > maxSupplementFilesCount) {
      setError(`单条资料最多上传 ${maxSupplementFilesCount} 个附件。`);
      return;
    }
    for (const file of incoming) {
      const invalid = validateSelectedFile(file);
      if (invalid) {
        setError(invalid);
        return;
      }
    }
    const existingBytes = existingFiles.reduce((sum, item) => sum + item.sizeBytes, 0);
    const pendingBytes = pendingFiles.reduce((sum, item) => sum + item.file.size, 0);
    const incomingBytes = incoming.reduce((sum, item) => sum + item.size, 0);
    if (existingBytes + pendingBytes + incomingBytes > maxSupplementTotalBytes) {
      setError('单条资料的附件总大小不能超过 40 MB。');
      return;
    }
    const next = incoming.map((file) => ({ id: crypto.randomUUID(), file }));
    setPendingFiles((current) => [...current, ...next]);
    if (!draft.body.trim() && incoming[0]) {
      const baseName = incoming[0].name.replace(/\.[^.]+$/, '').trim();
      if (baseName) update({ body: baseName });
    }
    setError('');
  }
  async function handleRemoveExisting(file: SupplementFile) {
    if (!own || removingId || busy) return;
    setRemovingId(file.id);
    setError('');
    try {
      await removeFile(`${endpoint}/${own.id}/files/${file.id}`);
      if (!mounted.current) return;
      setExistingFiles((current) => current.filter((item) => item.id !== file.id));
      received();
    } catch (cause) {
      if (mounted.current)
        setError(cause instanceof Error ? cause.message : '删除附件失败，请重试。');
    } finally {
      if (mounted.current) setRemovingId(null);
    }
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (controller.current) return;
    if (!draft.body.trim()) {
      setError('请填写补充说明。');
      return;
    }
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setError('');
    setProgress('');
    try {
      const preparedFiles = new Map<string, Awaited<ReturnType<typeof prepareUploadFile>>>();
      let bytes = existingFiles.reduce((sum, f) => sum + f.sizeBytes, 0);
      for (const item of pendingFiles) {
        setProgress(`正在检查附件：${item.file.name}`);
        const prepared = await prepareUploadFile(item.file);
        abort.signal.throwIfAborted();
        bytes += prepared.blob.size;
        if (bytes > maxSupplementTotalBytes) throw new Error('处理后的附件超过 40 MB，请减少文件。');
        preparedFiles.set(item.id, prepared);
      }
      let targetId = savedRecordId;
      if (!targetId) {
        const timeout = window.setTimeout(() => abort.abort(), 20000);
        try {
          const { id: requestId, ...content } = draft;
          const payload = {
            ...content,
            fileIds: pendingFiles.map(item => item.id),
            examKind: content.kind === 'materials' ? content.examKind : null,
            hasAnswer: content.kind === 'materials' ? content.hasAnswer : null,
          };
          await send(
            own ? `${endpoint}/${own.id}` : endpoint,
            own ? 'PUT' : 'POST',
            own ? { ...payload, revision: own.revision } : { id: requestId, ...payload },
            abort.signal,
          );
          targetId = own ? own.id : requestId;
          if (mounted.current) setSavedRecordId(targetId);
          // Reopen an interrupted submission from the owner's list, not as a duplicate draft.
          try { sessionStorage.removeItem(storageKey); } catch { /* storage optional */ }
        } finally {
          window.clearTimeout(timeout);
        }
      }
      if (pendingFiles.length) {
        const remaining = [...pendingFiles];
        const total = remaining.length;
        let uploaded = 0;
        while (remaining.length) {
          const item = remaining[0];
          if (mounted.current)
            setProgress(`正在上传附件 ${uploaded + 1} / ${total}：${item.file.name}`);
          const prepared = preparedFiles.get(item.id)!;
          const timeout = window.setTimeout(() => abort.abort(), 60000);
          try {
            const result = await uploadFile<{ file: SupplementFile }>(
              `${endpoint}/${targetId}/files`,
              prepared.blob,
              {
                'X-File-Id': item.id,
                'X-File-Size': String(prepared.blob.size),
                'X-File-Name': encodeURIComponent(prepared.name),
                'Content-Type': prepared.blob.type || 'application/octet-stream',
              },
              abort.signal,
            );
            remaining.shift();
            uploaded++;
            if (mounted.current) {
              setPendingFiles([...remaining]);
              setExistingFiles((current) =>
                current.some((f) => f.id === result.file.id) ? current : [...current, result.file],
              );
            }
          } finally {
            window.clearTimeout(timeout);
          }
        }
      }
      if (!mounted.current) return;
      setDone(true);
      setProgress('');
      received();
    } catch (cause) {
      if (mounted.current) {
        setProgress('');
        setError(
          abort.signal.aborted || cause instanceof TypeError
            ? '提交或上传结果未确认，请点击提交按钮原样重试；已保存的内容不会重复创建。'
            : cause instanceof Error
              ? cause.message
              : '提交失败，请原样重试。',
        );
      }
    } finally {
      controller.current = null;
      if (mounted.current) setBusy(false);
    }
  }
  return (
    <CommunityDialog
      title={own ? '修改我的补充资料' : '上传试卷 / 分享学习资料'}
      close={() => {
        if (savedRecordId && !done) received();
        close();
      }}
      busy={busy}
    >
      {done ? (
        <p role="status">
          资料已提交，审核通过后公开。<button onClick={close}>完成</button>
        </p>
      ) : (
        <form onSubmit={(event) => void submit(event)}>
          <div className="file-upload-field">
            <label htmlFor="supplement-file-input">选择试卷或资料文件（选填）</label>
            <input
              id="supplement-file-input"
              type="file"
              multiple
              accept={supplementFileAccept}
              disabled={busy || !!savedRecordId}
              onChange={(event) => {
                addFiles(event.currentTarget.files);
                event.currentTarget.value = '';
              }}
            />
            <p className="fine-print">
              PDF / 图片 / Word / PPT / ZIP，单文件 ≤ 15 MB，最多 10 个（图片自动去 EXIF）。
            </p>
            {!!existingFiles.length && (
              <SupplementFilesList
                files={existingFiles}
                fileHref={(file, download) =>
                  `${endpoint}/${own?.id ?? savedRecordId}/files/${file.id}${download ? '?download=1' : ''}`
                }
                onRemove={own && !savedRecordId && !busy ? (file) => void handleRemoveExisting(file) : undefined}
                removingId={removingId}
              />
            )}
            {!!pendingFiles.length && (
              <ul className="supplement-files pending-files" aria-label="待上传文件">
                {pendingFiles.map((item) => (
                  <li key={item.id}>
                    <div className="supplement-file-info">
                      <span className="supplement-file-name">{item.file.name}</span>
                      <small>{formatFileSize(item.file.size)} · 待上传</small>
                    </div>
                    <button
                      type="button"
                      className="text-button"
                      disabled={busy || !!savedRecordId}
                      onClick={() =>
                        setPendingFiles((current) => current.filter((row) => row.id !== item.id))
                      }
                    >
                      移除
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <label>
            简短说明
            <textarea
              className="compact-textarea"
              value={draft.body}
              required
              maxLength={2000}
              rows={2}
              disabled={busy || !!savedRecordId}
              onChange={(event) => {
                update({ body: event.target.value });
              }}
              placeholder="例如：2025 秋期末 A 卷（含答案），或备考经验 / 外部链接说明"
            />
          </label>
          <details
            className="review-context supplement-extra"
            open={extraOpen}
            onToggle={(event) => setExtraOpen(event.currentTarget.open)}
          >
            <summary>更多选填项（类型 / 外部链接 / 学期与教师）</summary>
            <div className="supplement-extra-fields">
              <div className="context-fields">
                <label>
                  补充类型
                  <select
                    value={draft.kind}
                    disabled={busy || !!savedRecordId}
                    onChange={(event) => {
                      update({ kind: event.target.value as keyof typeof supplementKinds });
                    }}
                  >
                    {Object.entries(supplementKinds).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                {draft.kind === 'materials' && (
                  <label>
                    资料细分
                    <select
                      value={draft.examKind ?? ''}
                      disabled={busy || !!savedRecordId}
                      onChange={(event) =>
                        update({ examKind: (event.target.value || null) as ExamKind | null })
                      }
                    >
                      <option value="">不填写</option>
                      {Object.entries(examKinds).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              {draft.kind === 'materials' && (
                <label className="checkbox-inline">
                  <input
                    type="checkbox"
                    checked={draft.hasAnswer === true}
                    disabled={busy || !!savedRecordId}
                    onChange={(event) => update({ hasAnswer: event.target.checked ? true : null })}
                  />
                  包含参考答案或解析
                </label>
              )}
              <label>
                外部资料链接
                <input
                  type="url"
                  value={draft.sourceUrl}
                  maxLength={2048}
                  disabled={busy || !!savedRecordId}
                  onChange={(event) => {
                    update({ sourceUrl: event.target.value });
                  }}
                  placeholder="https://…"
                />
              </label>
              <ContextFields value={draft} disabled={busy || !!savedRecordId} change={update} />
            </div>
          </details>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="form-actions form-actions-split">
            <span className="fine-print" role="status">
              {progress || '审核通过后公开'}
            </span>
            <button className="primary-button" disabled={busy} type="submit">
              {busy ? '正在提交…' : savedRecordId ? '重试上传剩余附件' : '提交资料'}
            </button>
          </div>
        </form>
      )}
    </CommunityDialog>
  );
}
