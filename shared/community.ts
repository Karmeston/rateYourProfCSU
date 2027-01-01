export const supplementKinds = {
  assessment: '考核与作业',
  materials: '试卷与学习资料',
  correction: '课程信息纠错',
  other: '其他补充',
} as const;
export const examKinds = {
  final: '期末试卷',
  midterm: '期中试卷',
  quiz: '随堂测验',
  recall: '考题回忆版',
  notes: '复习笔记',
  homework: '作业与实验参考',
} as const;
export type ExamKind = keyof typeof examKinds;
export const maxSupplementFileBytes = 15 * 1024 * 1024;
export const maxSupplementFilesCount = 10;
export const maxSupplementTotalBytes = 40 * 1024 * 1024;
// Hard ceiling below Cloudflare R2's 10 GB/month free storage tier (counts all unpruned R2 objects).
export const maxBucketTotalBytes = 8 * 1024 * 1024 * 1024;
export const attachmentMimeTypes: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.zip': 'application/zip',
};

export const supplementFileAccept = Object.keys(attachmentMimeTypes).join(',');
export const inlinePreviewMimeTypes = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
]);
export type SupplementFile = {
  id: string;
  originalName: string;
  contentType: string;
  sizeBytes: number;
  previewable: boolean;
  created_at: string;
  sha256?: string;
};
export type AttachmentResponse = {
  file: SupplementFile;
  revision: number;
  status?: 'uploading' | 'pending';
};
export const reportReasons = {
  spam: '广告或重复内容',
  abuse: '辱骂或攻击',
  personal_info: '泄露个人信息',
  inaccurate: '信息有误',
  other: '其他问题',
} as const;
export type ReviewContext = { term: string | null; teacherName: string | null };
export type ReviewDimensions = {
  grading: number | null;
  difficulty: number | null;
  workload: number | null;
  recommended: boolean | null;
};
export type ReviewDimensionSummary = {
  grading: { average: number | null; count: number };
  difficulty: { average: number | null; count: number };
  workload: { average: number | null; count: number };
  recommended: { rate: number | null; yes: number; count: number };
};
export const reviewDimensionScales = {
  grading: { label: '给分', low: '偏严', high: '友好' },
  difficulty: { label: '难度', low: '轻松', high: '较难' },
  workload: { label: '作业量', low: '较少', high: '较多' },
} as const;
export type ReviewScaleKey = keyof typeof reviewDimensionScales;
export type SupplementContent = ReviewContext & {
  kind: keyof typeof supplementKinds;
  body: string;
  sourceUrl: string | null;
  examKind: ExamKind | null;
  hasAnswer: boolean | null;
};
export type Supplement = SupplementContent & {
  id: string;
  created_at: string;
  updated_at: string | null;
  files: SupplementFile[];
};
export type OwnSupplement = Supplement & {
  incomplete?: boolean;
  status: 'published' | 'pending' | 'rejected';
  revision: number;
  withdrawn_at: string | null;
};
export type SupplementPage = {
  supplements: Supplement[];
  mine: OwnSupplement[];
  offset: number;
  mineOffset: number;
  hasMore: boolean;
  hasMoreMine: boolean;
};
export type OwnReview = ReviewContext &
  ReviewDimensions & {
    id: string;
    rating: number;
    body: string;
    status: 'published' | 'pending' | 'rejected';
    revision: number;
    withdrawn_at: string | null;
  };

export const communityPageSize = 20;
export type ReviewStats = { likes: number; dislikes: number; myVote: number; replyCount: number };
export type Review = ReviewContext & ReviewDimensions & ReviewStats & {
  id: string;
  rating: number;
  body: string;
  created_at: string;
  updated_at: string | null;
  isMine: number;
};
export type ReviewPage = {
  reviews: Review[];
  summary: {
    average: number | null;
    count: number;
    distribution: { rating: number; count: number }[];
    dimensions: ReviewDimensionSummary;
  };
  total: number;
  offset: number;
  limit: number;
  sort: 'latest' | 'helpful';
  rating: number | null;
  hasMore: boolean;
  myReview: OwnReview | null;
};
export type ReplyPage = {
  replies: { id: string; body: string; created_at: string }[];
  offset: number;
  hasMore: boolean;
};

export function termLabel(term: string) {
  const year = Number(term.slice(0, 4));
  return `${year}—${year + 1}学年${term.endsWith('1') ? '第一' : '第二'}学期`;
}
export function validTerm(value: unknown) {
  return value === null || (typeof value === 'string' && /^20\d{2}-[12]$/.test(value));
}
export function validTeacher(value: unknown) {
  return (
    value === null ||
    (typeof value === 'string' &&
      value.trim().length > 0 &&
      value.length <= 80 &&
      !value.includes('\0'))
  );
}
export function validDimensionScore(value: unknown) {
  return (
    value === null ||
    (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5)
  );
}
export function validRecommended(value: unknown) {
  return value === null || typeof value === 'boolean';
}
export function validExamKind(value: unknown) {
  return value === null || (typeof value === 'string' && Object.hasOwn(examKinds, value));
}
export function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
