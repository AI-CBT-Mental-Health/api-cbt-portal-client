import { findProgram } from './cbtReference.js';

export function findSystemTemplateReference(id: string): ReturnType<typeof findProgram> {
  const referenceIds: Record<string, string> = {
    'tpl-brief-cbt-depression': 'brief-cbt-depression',
    'tpl-brief-cbt-anxiety': 'brief-cbt-anxiety',
  };
  return findProgram(referenceIds[id]);
}

type ReferenceTemplate = {
  name: string;
  shortTitle: string;
  description: string;
  sessionCount: number;
  source: string;
  sessions: {
    number: number;
    title: string;
    description: string;
    objectives: string[];
    agenda: { item: string }[];
  }[];
};

export function applyReferenceTemplate<T extends { id: string }>(
  template: T,
): T | (T & ReferenceTemplate) {
  const reference = findSystemTemplateReference(template.id);
  if (!reference) return template;

  return {
    ...template,
    name: `${reference.title} (${reference.sessionCount} buổi)`,
    shortTitle: reference.title,
    description: `Đề cương mẫu tham khảo: ${reference.sourceRef}. Tham vấn viên điều chỉnh theo đánh giá và mục tiêu của thân chủ.`,
    sessionCount: reference.sessionCount,
    source: reference.sourceRef,
    sessions: reference.sessions.map((session) => ({
      number: session.number,
      title: session.title,
      description: session.objectives.join('; '),
      objectives: [...session.objectives],
      agenda: session.agenda.map((item) => ({ item })),
    })),
  };
}
