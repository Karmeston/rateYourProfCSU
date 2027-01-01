import { maxSupplementFileBytes } from '../shared/community.ts';

const allowedExtensions = new Set([
  '.pdf',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.doc',
  '.docx',
  '.ppt',
  '.pptx',
  '.zip',
]);
const imageExtensions = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const maxImageEdge = 2400;

export function fileExtension(name: string) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
}

export function validateSelectedFile(file: Pick<File, 'name' | 'size'>): string | null {
  const ext = fileExtension(file.name);
  if (!allowedExtensions.has(ext))
    return `“${file.name}”格式不支持（支持 PDF、JPG/PNG/WebP、Word、PPT、ZIP）。`;
  if (file.size <= 0) return `“${file.name}”内容为空。`;
  if (file.size > maxSupplementFileBytes) return `“${file.name}”超过 15 MB 上限。`;
  return null;
}

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Image decode failed'));
    };
    image.src = url;
  });
}

// Re-encode uploaded photos through Canvas to strip EXIF metadata and keep high-DPI photos compact.
export async function prepareUploadFile(file: File): Promise<{ blob: Blob; name: string }> {
  const ext = fileExtension(file.name);
  if (!imageExtensions.has(ext)) {
    return { blob: file, name: file.name };
  }
  try {
    const img = await loadImage(file);
    const longest = Math.max(img.naturalWidth, img.naturalHeight);
    const scale = longest > maxImageEdge ? maxImageEdge / longest : 1;
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(img, 0, 0, width, height);
    const outputMime =
      ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    const quality = outputMime === 'image/png' ? undefined : 0.88;
    const encoded = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, outputMime, quality),
    );
    if (encoded && encoded.type === outputMime && encoded.size > 0 && encoded.size <= maxSupplementFileBytes) {
      return { blob: encoded, name: file.name };
    }
  } catch {
    // An original photo may contain GPS coordinates. Never send it as a fallback.
  }
  throw new Error('图片去除元数据失败，请重新导出为 JPG 或 PNG 后再上传。');
}
