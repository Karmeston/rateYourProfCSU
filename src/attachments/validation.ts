import { attachmentMimeTypes } from '../../shared/community.ts';

function hasPrefix(bytes: Uint8Array, signature: readonly number[]) {
  if (bytes.length < signature.length) return false;
  for (let i = 0; i < signature.length; i++) if (bytes[i] !== signature[i]) return false;
  return true;
}

function matchesMagic(ext: string, bytes: Uint8Array) {
  switch (ext) {
    case '.pdf':
      return hasPrefix(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
    case '.jpg':
    case '.jpeg':
      return hasPrefix(bytes, [0xff, 0xd8, 0xff]);
    case '.png':
      return hasPrefix(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case '.webp':
      return (
        bytes.length >= 12 &&
        hasPrefix(bytes, [0x52, 0x49, 0x46, 0x46]) &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
      );
    case '.docx':
    case '.pptx':
      return hasPrefix(bytes, [0x50, 0x4b, 0x03, 0x04]);
    case '.zip':
      return (
        hasPrefix(bytes, [0x50, 0x4b, 0x03, 0x04]) ||
        hasPrefix(bytes, [0x50, 0x4b, 0x05, 0x06])
      );
    case '.doc':
    case '.ppt':
      return hasPrefix(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    default:
      return false;
  }
}

function sanitizeFileName(raw: string): string | null {
  const leaf = raw
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    ?.replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '')
    .trim();
  if (!leaf || leaf.length > 200) return null;
  return leaf;
}

export function detectAllowedFile(rawName: string, bytes: Uint8Array) {
  const originalName = sanitizeFileName(rawName);
  if (!originalName) return null;
  const dot = originalName.lastIndexOf('.');
  if (dot <= 0) return null;
  const ext = originalName.slice(dot).toLowerCase();
  const contentType = attachmentMimeTypes[ext];
  if (!contentType || !matchesMagic(ext, bytes)) return null;
  // Reject EXIF signatures from older clients too, including PNG eXIf and WebP EXIF.
  if (contentType.startsWith('image/')) {
    for (let i = 0; i + 3 < bytes.length; i++) {
      if (bytes[i + 1] !== 0x58 && bytes[i + 1] !== 0x78) continue;
      const tag = String.fromCharCode(bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]);
      if (tag === 'eXIf' || tag === 'EXIF' ||
          (tag === 'Exif' && bytes[i + 4] === 0 && bytes[i + 5] === 0)) return null;
    }
  }
  return { originalName, ext, contentType };
}
