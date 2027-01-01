import {
  supplementKinds,
  validExamKind,
  validRecommended,
  validTerm,
  validTeacher,
  type SupplementContent,
} from '../shared/community.ts';

export type SupplementDraft = Omit<SupplementContent, 'sourceUrl' | 'examKind' | 'hasAnswer'> & {
  id: string;
  sourceUrl: string;
  examKind?: SupplementContent['examKind'];
  hasAnswer?: SupplementContent['hasAnswer'];
};

export function readSupplementDraft(value: string | null): SupplementDraft | null {
  try {
    const draft = JSON.parse(value ?? 'null') as Partial<SupplementDraft> | null;
    const examKind = draft?.examKind ?? null;
    const hasAnswer = draft?.hasAnswer ?? null;
    if (
      !draft ||
      typeof draft.id !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(draft.id) ||
      typeof draft.kind !== 'string' ||
      !Object.prototype.hasOwnProperty.call(supplementKinds, draft.kind) ||
      typeof draft.body !== 'string' ||
      draft.body.length > 2000 ||
      draft.body.includes('\0') ||
      typeof draft.sourceUrl !== 'string' ||
      draft.sourceUrl.length > 2048 ||
      draft.sourceUrl.includes('\0') ||
      !validTerm(draft.term ?? null) ||
      !validTeacher(draft.teacherName ?? null) ||
      !validExamKind(examKind) ||
      !validRecommended(hasAnswer)
    )
      return null;
    // A draft may contain an incomplete URL; server validation still applies at submission.
    return {
      id: draft.id,
      kind: draft.kind as SupplementDraft['kind'],
      body: draft.body,
      sourceUrl: draft.sourceUrl,
      term: draft.term ?? null,
      teacherName: draft.teacherName ?? null,
      ...(draft.examKind !== undefined ? { examKind } : {}),
      ...(draft.hasAnswer !== undefined ? { hasAnswer } : {}),
    };
  } catch {
    return null;
  }
}
