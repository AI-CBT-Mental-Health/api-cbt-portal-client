/**
 * Session content — giáo án + tài liệu đính kèm của một buổi học.
 *
 * Pure module (không import Express/Drizzle). `materials` nằm trong cột `ntext`
 * dạng JSON array, nên mọi lần đọc đều đi qua `parseMaterials` để một dòng hỏng
 * không làm sập endpoint danh sách curriculum.
 */
import { z } from 'zod';

/** Giới hạn số tài liệu / buổi — chặn payload phình to trong cột `ntext`. */
export const MAX_MATERIALS_PER_SESSION = 20;

/** Giới hạn độ dài HTML giáo án (ký tự). */
export const MAX_LESSON_PLAN_LENGTH = 200_000;

/**
 * Một tài liệu đính kèm.
 *
 * `url` bắt buộc `https://` — URL này được render thành link/iframe ở FE, nên
 * `javascript:` / `data:` / `http:` bị chặn tại biên hệ thống.
 */
export const materialSchema = z.object({
  url: z
    .string()
    .max(1000)
    .refine(
      (v) => v.startsWith('/api/v1/media/') || (v.startsWith('https://') && URL.canParse(v)),
      {
        message: 'url phải là https:// hoặc đường dẫn media nội bộ /api/v1/media/',
      },
    ),
  name: z.string().min(1).max(255),
  instructions: z.string().max(2000).optional(),
  mime: z.string().max(150).nullable().optional(),
  size: z.number().int().min(0).nullable().optional(),
  publicId: z.string().max(300).nullable().optional(),
});

export type SessionMaterial = z.infer<typeof materialSchema>;

/**
 * `ntext` JSON → mảng material hợp lệ.
 *
 * Chấp nhận cả chuỗi (raw từ DB) lẫn mảng đã parse (idempotent). Phần tử sai
 * shape bị loại thay vì làm hỏng cả danh sách.
 */
export function parseMaterials(raw: string | unknown[] | null | undefined): SessionMaterial[] {
  const list = toArray(raw);
  const out: SessionMaterial[] = [];
  for (const item of list) {
    const parsed = materialSchema.safeParse(item);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

/** Mảng material → chuỗi JSON để ghi vào `ntext` (cắt theo giới hạn). */
export function serializeMaterials(materials: readonly SessionMaterial[] | undefined): string {
  return JSON.stringify((materials ?? []).slice(0, MAX_MATERIALS_PER_SESSION));
}

/**
 * Bản curriculum không kèm giáo án / tài liệu (trả về mới, không mutate).
 *
 * Endpoint danh sách/chi tiết mở cho mọi role; client chỉ được đọc nội dung
 * học qua endpoint `/study` (có kiểm tra enrollment).
 */
export function redactSessionContent<
  S extends { lessonPlan?: string | null; materials?: unknown[] },
  C extends { sessions: S[] },
>(curriculum: C): C {
  return {
    ...curriculum,
    sessions: curriculum.sessions.map((s) => ({ ...s, lessonPlan: null, materials: [] })),
  };
}

function toArray(raw: string | unknown[] | null | undefined): unknown[] {
  if (raw == null || raw === '') return [];
  if (Array.isArray(raw)) return raw;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
