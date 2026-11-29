import { z } from 'zod';
import { AppError } from '../../../core/errors/AppError.js';

export const submissionSchema = z
  .object({
    html: z.string().max(200000).optional(),
    text: z.string().max(50000).optional(),
    attachments: z
      .array(z.object({ id: z.string().min(1).max(64) }).strict())
      .max(10)
      .default([]),
  })
  .refine(
    (answer) => !!answer.text?.trim() || answer.attachments.length > 0,
    'Bài làm phải có nội dung hoặc tệp đính kèm.',
  );

export const rubricSchema = z
  .array(
    z.object({
      id: z.string().min(1).max(64),
      label: z.string().trim().min(1).max(200),
      maxScore: z.number().int().min(1).max(100),
    }),
  )
  .max(20)
  .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length);

export const reviewSchema = z.object({
  version: z.number().int().min(1),
  action: z.enum(['draft', 'publish', 'revision']),
  score: z.number().int().min(0).max(100),
  feedback: z.string().max(2000).default(''),
  criteria: z
    .array(z.object({ id: z.string().max(64), score: z.number().int().min(0).max(100) }))
    .max(20)
    .default([]),
  comments: z
    .array(
      z.object({
        fileId: z.string().max(64),
        location: z.string().max(200),
        text: z.string().trim().min(1).max(2000),
      }),
    )
    .max(100)
    .default([]),
});

export function reviewScore(
  rubric: z.infer<typeof rubricSchema>,
  grades: { id: string; score: number }[],
): number {
  if (
    !rubric.length ||
    grades.length !== rubric.length ||
    new Set(grades.map((g) => g.id)).size !== grades.length
  )
    throw AppError.validation({}, 'Vui lòng chấm đủ các tiêu chí.');
  let total = 0;
  let maximum = 0;
  for (const criterion of rubric) {
    const grade = grades.find((g) => g.id === criterion.id);
    if (!grade || grade.score > criterion.maxScore || grade.score < 0)
      throw AppError.validation({}, 'Điểm tiêu chí không hợp lệ.');
    total += grade.score;
    maximum += criterion.maxScore;
  }
  return Math.round((total / maximum) * 100);
}
