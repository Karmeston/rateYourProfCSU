import {
  examKinds,
  formatFileSize,
  type ExamKind,
  type SupplementFile,
} from '../shared/community';

export function SupplementMetaTags({
  examKind,
  hasAnswer,
}: {
  examKind?: ExamKind | null;
  hasAnswer?: boolean | null;
}) {
  const tags = [
    examKind ? examKinds[examKind] : null,
    hasAnswer === true ? '含参考答案' : null,
  ].filter((item): item is string => Boolean(item));
  if (!tags.length) return null;
  return (
    <ul className="dimension-tags" aria-label="资料属性">
      {tags.map((tag) => (
        <li key={tag}>{tag}</li>
      ))}
    </ul>
  );
}

export function SupplementFilesList({
  files,
  fileHref,
  onRemove,
  removingId,
}: {
  files?: SupplementFile[];
  fileHref: (file: SupplementFile, download: boolean) => string;
  onRemove?: (file: SupplementFile) => void;
  removingId?: string | null;
}) {
  if (!files?.length) return null;
  return (
    <ul className="supplement-files" aria-label="附件列表">
      {files.map((file) => (
        <li key={file.id}>
          <div className="supplement-file-info">
            <span className="supplement-file-name">{file.originalName}</span>
            <small>{formatFileSize(file.sizeBytes)}</small>
          </div>
          <div className="supplement-file-actions">
            {file.previewable && (
              <a
                className="text-button"
                href={fileHref(file, false)}
                target="_blank"
                rel="noopener noreferrer"
              >
                预览 ↗
              </a>
            )}
            <a className="text-button" href={fileHref(file, true)} download={file.originalName}>
              下载
            </a>
            {onRemove && (
              <button
                type="button"
                className="text-button"
                disabled={removingId === file.id}
                onClick={() => onRemove(file)}
              >
                {removingId === file.id ? '删除中…' : '删除'}
              </button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
