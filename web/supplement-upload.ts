import { maxSupplementTotalBytes, type AttachmentResponse, type SupplementFile } from '../shared/community.ts';
import { prepareUploadFile } from './file-prepare.ts';
import { uploadFile } from './visitor.ts';

export type PendingFile = { id: string; file: File };
type PreparedFile = { id: string; originalName: string; blob: Blob; name: string };
type Progress = (message: string) => void;

// Complete all image conversions before posting the manifest. A conversion error leaves no submission.
export async function prepareQueue(
  pending: PendingFile[], existing: SupplementFile[], signal: AbortSignal, progress: Progress,
) {
  const queue: PreparedFile[] = [];
  let bytes = existing.reduce((sum, file) => sum + file.sizeBytes, 0);
  for (const { id, file } of pending) {
    signal.throwIfAborted();
    progress(`正在检查附件：${file.name}`);
    const prepared = await prepareUploadFile(file);
    signal.throwIfAborted();
    bytes += prepared.blob.size;
    if (bytes > maxSupplementTotalBytes) throw new Error('处理后的附件超过 40 MB，请减少文件。');
    queue.push({ id, originalName: file.name, ...prepared });
  }
  return queue;
}

// Acknowledge one file at a time. Failed and unstarted files keep their IDs for the next attempt.
export async function uploadQueue(
  url: string, queue: PreparedFile[], controller: AbortController,
  progress: Progress, uploaded: (file: SupplementFile) => void,
) {
  for (const [index, item] of queue.entries()) {
    controller.signal.throwIfAborted();
    progress(`正在上传附件 ${index + 1} / ${queue.length}：${item.originalName}`);
    const timeout = setTimeout(() => controller.abort(), 60000);
    try {
      const { file } = await uploadFile<AttachmentResponse>(url, item.blob, {
        'X-File-Id': item.id,
        'X-File-Size': String(item.blob.size),
        'X-File-Name': encodeURIComponent(item.name),
        'Content-Type': item.blob.type || 'application/octet-stream',
      }, controller.signal);
      uploaded(file);
    } finally {
      clearTimeout(timeout);
    }
  }
}
