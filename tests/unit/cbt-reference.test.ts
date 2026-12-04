/**
 * CBT reference catalog — contract domain.
 *
 * Nguồn: "A Provider's Guide to Brief Cognitive Behavioral Therapy" (VA MIRECC,
 * 2021) và "A Therapist's Guide to Brief Cognitive Behavioral Therapy".
 *
 * ## Ràng buộc nội dung (quan trọng cho review lâm sàng)
 *
 * - Mọi `page` trong catalog là **trang in** của sách, KHÔNG phải trang PDF.
 *   Mỗi entry giữ cả `printedPage` và `pdfPage` để tra cứu được cả hai.
 * - KHÔNG được bịa thời lượng buổi hay ngưỡng triệu chứng rồi gán cho sách.
 *   Catalog chỉ chứa những gì sách thực sự nói.
 * - 2 outline mẫu trong Appendix B đều có **8 buổi** (Provider pp.161-164).
 *   Bản seed cũ nói "6 buổi" và gán nguồn "Appendix B" là sai.
 */
import { describe, expect, it } from 'vitest';

import {
  CBT_REFERENCE_VERSION,
  findModule,
  findProgram,
  findSource,
  getCbtReferenceCatalog,
  getModulesBySource,
  getProgramSession,
  getWorksheet,
  listModules,
  listPrograms,
  listWorksheets,
} from '../../src/modules/treatment/domain/cbtReference.js';

describe('CBT reference catalog — nguồn', () => {
  it('có đúng 2 nguồn: provider + therapist', () => {
    const sources = getCbtReferenceCatalog().sources;
    expect(sources).toHaveLength(2);
    expect(sources.map((s) => s.id).sort()).toEqual(['provider-guide', 'therapist-guide']);
  });

  it('mỗi nguồn có id, version, title và trang in', () => {
    for (const source of getCbtReferenceCatalog().sources) {
      expect(source.id).toBeTruthy();
      expect(source.version).toBeTruthy();
      expect(source.title).toBeTruthy();
      expect(source.printedPageCount).toBeGreaterThan(0);
      expect(source.pdfPageCount).toBeGreaterThan(0);
    }
  });

  it('version của catalog ổn định + non-empty', () => {
    expect(CBT_REFERENCE_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(getCbtReferenceCatalog().version).toBe(CBT_REFERENCE_VERSION);
  });

  it('findSource trả đúng nguồn, không tìm thấy → null', () => {
    expect(findSource('provider-guide')?.title).toContain('Provider');
    expect(findSource('therapist-guide')?.title).toContain('Therapist');
    expect(findSource('khong-ton-tai')).toBeNull();
    expect(findSource(undefined)).toBeNull();
  });

  it('trang in của provider guide là 164 trang, therapist guide 117 trang', () => {
    // Provider: Appendix B kết thúc ở trang in 164. Therapist: outline #2 hết 117.
    expect(findSource('provider-guide')?.printedPageCount).toBe(164);
    expect(findSource('therapist-guide')?.printedPageCount).toBe(117);
  });
});

describe('CBT reference catalog — module', () => {
  it('provider guide có đủ 18 module, đánh số 1..18 liên tục', () => {
    const modules = listModules('provider-guide');
    expect(modules).toHaveLength(18);
    expect(modules.map((m) => m.number)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
  });

  it('mỗi module có objectives + agenda không rỗng', () => {
    for (const module of listModules()) {
      expect(module.objectives.length, `module ${module.number}`).toBeGreaterThan(0);
      expect(module.agenda.length, `module ${module.number}`).toBeGreaterThan(0);
    }
  });

  it('mỗi module có id ổn định, nguồn, số module, trang in và trang PDF', () => {
    for (const module of listModules()) {
      expect(module.id).toMatch(/^provider-m\d{2}$|^therapist-m\d{2}$/);
      expect(module.sourceId).toBeTruthy();
      expect(module.number).toBeGreaterThanOrEqual(1);
      expect(module.printedPage).toBeGreaterThan(0);
      expect(module.pdfPage).toBeGreaterThan(0);
    }
  });

  it('trang in của module khớp trang bắt đầu module trong sách', () => {
    // Đây là trang có tiêu đề "Module N: ..." (không phải số trang trong
    // bảng mục lục — bảng mục lục trỏ tới trang mở đầu phần "ESSENTIAL
    // PSYCHOTHERAPY SKILLS", còn module 1-6 bắt đầu từ trang sau đó).
    expect(findModule('provider-guide', 1)?.printedPage).toBe(6);
    expect(findModule('provider-guide', 9)?.printedPage).toBe(62);
    expect(findModule('provider-guide', 11)?.printedPage).toBe(71);
    expect(findModule('provider-guide', 13)?.printedPage).toBe(91);
    expect(findModule('provider-guide', 16)?.printedPage).toBe(119);
    expect(findModule('provider-guide', 18)?.printedPage).toBe(134);
  });

  it('trang in module = trang PDF cho provider guide (bản PDF không lệch)', () => {
    for (const module of listModules('provider-guide')) {
      expect(module.printedPage, module.id).toBe(module.pdfPage);
    }
  });

  it('findModule tra đúng module, sai số → null', () => {
    expect(findModule('provider-guide', 13)?.title).toContain('Behavioral Activation');
    expect(findModule('provider-guide', 99)).toBeNull();
    expect(findModule('khong-ton-tai', 1)).toBeNull();
  });

  it('getModulesBySource trả về module của đúng nguồn', () => {
    const modules = getModulesBySource('therapist-guide');
    expect(modules.length).toBeGreaterThan(0);
    expect(modules.every((m) => m.sourceId === 'therapist-guide')).toBe(true);
  });

  it('module có worksheetIds trỏ tới worksheet tồn tại', () => {
    const all = listWorksheets();
    for (const module of listModules()) {
      for (const worksheetId of module.worksheetIds) {
        expect(
          all.some((w) => w.id === worksheetId),
          `module ${module.number} -> worksheet ${worksheetId}`,
        ).toBe(true);
      }
    }
  });
});

describe('CBT reference catalog — worksheet', () => {
  it('mỗi worksheet có worksheet ID ổn định, tên, trang in + trang PDF', () => {
    const worksheets = listWorksheets();
    expect(worksheets.length).toBeGreaterThan(0);
    for (const worksheet of worksheets) {
      // `ws-` cho Provider Guide, `tw-` cho Therapist Guide.
      expect(worksheet.id).toMatch(/^(ws|tw)-[a-z0-9-]+$/);
      expect(worksheet.title).toBeTruthy();
      expect(worksheet.printedPage).toBeGreaterThan(0);
      expect(worksheet.pdfPage).toBeGreaterThan(0);
      expect(['provider-guide', 'therapist-guide']).toContain(worksheet.sourceId);
    }
  });

  it('có các handout chính: Thought Record, Bridging Sessions, Activities Checklist', () => {
    const ids = listWorksheets().map((w) => w.id);
    expect(ids).toContain('ws-thought-record-7col');
    expect(ids).toContain('ws-bridging-sessions');
    expect(ids).toContain('ws-activities-checklist');
  });

  it('getWorksheet trả đúng worksheet, không tìm thấy → null', () => {
    expect(getWorksheet('ws-bridging-sessions')?.title).toBe('Bridging Sessions');
    expect(getWorksheet('khong-ton-tai')).toBeNull();
  });
});

describe('CBT reference catalog — program (2 outline mẫu Appendix B)', () => {
  it('có đúng 2 program', () => {
    expect(listPrograms()).toHaveLength(2);
  });

  it('CẢ HAI program đều có 8 buổi (Provider pp.161-164)', () => {
    for (const program of listPrograms()) {
      expect(program.sessionCount, program.id).toBe(8);
      expect(program.sessions, program.id).toHaveLength(8);
    }
  });

  it('program anxiety KHÔNG phải 6 buổi (bản seed cũ sai)', () => {
    const anxiety = findProgram('brief-cbt-anxiety');
    expect(anxiety).not.toBeNull();
    expect(anxiety!.sessionCount).toBe(8);
    expect(anxiety!.sessions).toHaveLength(8);
  });

  it('program depression có 8 buổi', () => {
    const depression = findProgram('brief-cbt-depression');
    expect(depression).not.toBeNull();
    expect(depression!.sessions).toHaveLength(8);
  });

  it('mỗi buổi có number liên tục 1..8, title, objectives, agenda', () => {
    for (const program of listPrograms()) {
      expect(program.sessions.map((s) => s.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
      for (const session of program.sessions) {
        expect(session.title, `${program.id} #${session.number}`).toBeTruthy();
        expect(session.objectives.length, `${program.id} #${session.number}`).toBeGreaterThan(0);
        expect(session.agenda.length, `${program.id} #${session.number}`).toBeGreaterThan(0);
      }
    }
  });

  it('buổi có moduleId trỏ tới module của sách', () => {
    for (const program of listPrograms()) {
      for (const session of program.sessions) {
        if (!session.moduleId) continue;
        expect(findModuleById(session.moduleId), `${program.id} #${session.number}`).not.toBeNull();
      }
    }
  });

  it('program có sourceId + sourceRef trỏ tới Appendix B', () => {
    for (const program of listPrograms()) {
      expect(program.sourceId).toBeTruthy();
      expect(program.sourceRef).toContain('Appendix B');
    }
  });

  it('anxiety program nội dung đúng theo Provider p.163-164', () => {
    const anxiety = findProgram('brief-cbt-anxiety')!;
    const s2 = anxiety.sessions.find((s) => s.number === 2)!;
    expect(s2.objectives.join(' ')).toContain('thư giãn cơ tiến trình');
    const s3 = anxiety.sessions.find((s) => s.number === 3)!;
    expect(s3.objectives.join(' ')).toContain('hình ảnh tưởng tượng');
    const s4 = anxiety.sessions.find((s) => s.number === 4)!;
    expect(s4.objectives.join(' ')).toContain('3 cột');
    expect(s4.objectives.join(' ')).toContain('hot thought');
    const s8 = anxiety.sessions.find((s) => s.number === 8)!;
    expect(s8.objectives.join(' ')).toContain('phòng ngừa tái phát');
  });

  it('depression program nội dung đúng theo Provider p.161-162', () => {
    const depression = findProgram('brief-cbt-depression')!;
    const s2 = depression.sessions.find((s) => s.number === 2)!;
    expect(s2.objectives.join(' ')).toContain('Behavioral Activation');
    const s4 = depression.sessions.find((s) => s.number === 4)!;
    expect(s4.objectives.join(' ')).toContain('hot thought');
    const s6 = depression.sessions.find((s) => s.number === 6)!;
    expect(s6.objectives.join(' ')).toContain('7 cột');
  });

  it('getProgramSession trả đúng buổi, sai số → null', () => {
    expect(getProgramSession('brief-cbt-anxiety', 1)?.number).toBe(1);
    expect(getProgramSession('brief-cbt-anxiety', 99)).toBeNull();
    expect(getProgramSession('khong-ton-tai', 1)).toBeNull();
  });

  it('program KHÔNG gán thời lượng buổi hay ngưỡng triệu chứng từ sách', () => {
    // Không được bịa: sách không nói "buổi 50 phút" / "PHQ-9 >= 15".
    for (const program of listPrograms()) {
      expect(program.sessionDurationMin ?? null).toBeNull();
      expect(JSON.stringify(program)).not.toMatch(/PHQ-9\s*[>≥]/i);
    }
  });
});

describe('CBT reference catalog — trả về & bất biến', () => {
  it('catalog có version, sources, modules, programs, worksheets', () => {
    const catalog = getCbtReferenceCatalog();
    expect(catalog.version).toBe(CBT_REFERENCE_VERSION);
    expect(catalog.sources.length).toBeGreaterThan(0);
    expect(catalog.modules.length).toBeGreaterThan(0);
    expect(catalog.programs.length).toBeGreaterThan(0);
    expect(catalog.worksheets.length).toBeGreaterThan(0);
  });

  it('catalog là dữ liệu bất biến — không mutate được', () => {
    const catalog = getCbtReferenceCatalog();
    expect(Object.isFrozen(catalog)).toBe(true);
    expect(Object.isFrozen(catalog.sources)).toBe(true);
    expect(Object.isFrozen(catalog.programs)).toBe(true);
  });

  it('gọi nhiều lần trả về cùng object (không tạo mới)', () => {
    expect(getCbtReferenceCatalog()).toBe(getCbtReferenceCatalog());
  });

  it('module/session IDs là duy nhất', () => {
    const moduleIds = listModules().map((m) => m.id);
    expect(new Set(moduleIds).size).toBe(moduleIds.length);
    const worksheetIds = listWorksheets().map((w) => w.id);
    expect(new Set(worksheetIds).size).toBe(worksheetIds.length);
  });
});

/** Helper nội bộ — tương đương `findModule` nhưng theo ID đầy đủ. */
function findModuleById(id: string) {
  return listModules().find((m) => m.id === id) ?? null;
}
