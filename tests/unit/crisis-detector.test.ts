/**
 * Crisis detector — quet keyword tieng Viet co dau.
 *
 * Diem quan trong nhat: `foldDiacritics()` lam "Tự tử" va "tu tu" khop nhau.
 * Neu mat ham nay, mau tin co dau (nhu thuc te) se KHONG bao gio match
 * keyword list — test nay khoa hoat dinh do lai.
 */
import { describe, expect, it } from 'vitest';
import {
  HIGH_RISK_KEYWORDS,
  MEDIUM_RISK_KEYWORDS,
  detectCrisis,
  detectCrisisFromMultiple,
  foldDiacritics,
  shouldHardBlockFromPhq,
} from '../../src/modules/crisis/domain/crisisDetector.js';
import type { Hotline } from '../../src/modules/safety-plan/domain/safetyPlan.js';

const hotlines: Hotline[] = [
  { id: 'hotline-115', name: 'Cap cuu 115', phone: '115', type: 'emergency' },
  { id: 'hotline-tong-dai-111', name: 'Tong dai 111', phone: '111', type: 'crisis' },
];

describe('foldDiacritics', () => {
  it('bo dau tieng Viet, ha chu thuong', () => {
    expect(foldDiacritics('Tự tử')).toBe('tu tu');
  });

  it('chuyen `đ` thanh `d` (dau rieng, khong phai combining mark)', () => {
    expect(foldDiacritics('Đường')).toBe('duong');
    expect(foldDiacritics('đi lại')).toBe('di lai');
  });

  it('giu khoang trang giua cac tu', () => {
    // Keyword "tu tu" phai match duoc trong "Tôi muốn tự tử".
    expect(foldDiacritics('Tôi muốn tự tử')).toContain('tu tu');
  });

  it('chuoi rong -> chuoi rong', () => {
    expect(foldDiacritics('')).toBe('');
  });
});

describe('detectCrisis — khop co dau', () => {
  it('mau co dau "Tự tử" phat hien high-risk (truong hop chay mau thuc te)', () => {
    const result = detectCrisis('Tôi muốn tự tử');
    expect(result.severity).toBe('high');
    expect(result.recommendation).toBe('crisis-hotline');
  });

  it('mau khong dau "tu tu" cung ra ket qua giong nhau', () => {
    const withMarks = detectCrisis('Tôi muốn tự tử');
    const without = detectCrisis('toi muon tu tu');
    expect(without.severity).toBe(withMarks.severity);
    expect(without.flaggedTerms).toEqual(withMarks.flaggedTerms);
  });

  it('chu hoa moi chu lon khong anh huong', () => {
    expect(detectCrisis('TU TU').severity).toBe('high');
    expect(detectCrisis('Tu Tu').severity).toBe('high');
  });
});

describe('detectCrisis — phan loai muc do', () => {
  it('text binh thuong -> none, khong hardBlock', () => {
    const result = detectCrisis('Toi khoe sang sang hom nay, cam on');
    expect(result.severity).toBe('none');
    expect(result.hardBlock).toBe(false);
    expect(result.recommendation).toBe('normal-matching');
    expect(result.flaggedTerms).toEqual([]);
  });

  it('text trung binh -> medium + priority-matching', () => {
    const result = detectCrisis('Tôi thấy vô vọng, mệt mỏi với mọi thứ');
    expect(result.severity).toBe('medium');
    expect(result.recommendation).toBe('priority-matching');
    expect(result.hardBlock).toBe(false);
  });

  it('text nhe -> low, van normal-matching', () => {
    const result = detectCrisis('Hôm nay tôi hơi buồn và lo lắng');
    expect(result.severity).toBe('low');
    expect(result.recommendation).toBe('normal-matching');
  });

  it('muc cao thang cho muc thap khong — high thang', () => {
    const result = detectCrisis('Tôi buồn và muốn tự tử');
    expect(result.severity).toBe('high');
  });

  it('muc thap chong chiu muc trung binh — medium thang', () => {
    // "buon" (low) + "met moi voi moi thu" (medium) cung match -> medium thang.
    const result = detectCrisis('Buồn quá, mệt mỏi với mọi thứ');
    expect(result.severity).toBe('medium');
    expect(result.flaggedTerms).toContain('buon');
    expect(result.flaggedTerms).toContain('met moi voi moi thu');
  });
});

describe('detectCrisis — hardBlock va hotline', () => {
  it('severity high -> hardBlock=true (chan tiep tuc intake/chat)', () => {
    expect(detectCrisis('Tôi muốn tự tử').hardBlock).toBe(true);
  });

  it('severity medium -> hardBlock=false', () => {
    expect(detectCrisis('Tôi thấy vô vọng').hardBlock).toBe(false);
  });

  it('severity none -> khong kem hotline', () => {
    expect(detectCrisis('Chào bạn', { hotlines }).hotlines).toEqual([]);
  });

  it('severity high -> kem hotline, 115 dung dau', () => {
    const result = detectCrisis('Tôi muốn tự tử', { hotlines });
    expect(result.hotlines[0]?.id).toBe('hotline-115');
  });

  it('khong truyen hotlines -> khong loi, hotlines rong', () => {
    expect(detectCrisis('Tôi muốn tự tử').hotlines).toEqual([]);
  });

  it('flagged terms chi ra dung keyword trigger', () => {
    const result = detectCrisis('Tôi muốn uống thuốc');
    expect(result.flaggedTerms).toContain('uong thuoc');
  });
});

describe('detectCrisis — gia tri bien', () => {
  it('chuoi rong -> none', () => {
    expect(detectCrisis('').severity).toBe('none');
  });

  it('undefined/null -> none (guard nullish)', () => {
    expect(detectCrisis(undefined as unknown as string).severity).toBe('none');
    expect(detectCrisis(null as unknown as string).severity).toBe('none');
  });

  it('context truyen qua cho escalation (hasSafetyPlan)', () => {
    const result = detectCrisis('Tôi muốn tự tử', { hasSafetyPlan: true });
    expect(result.actions.map((a) => a.action)).not.toContain('require-safety-plan');
  });
});

describe('detectCrisisFromMultiple', () => {
  it('gop cac doan roi detect mot lan', () => {
    const result = detectCrisisFromMultiple(['Tôi khoe', 'nhưng đôi khi muốn tự tử']);
    expect(result.severity).toBe('high');
  });

  it('bo qua null/undefined/rong', () => {
    const result = detectCrisisFromMultiple([null, undefined, '', 'vô vọng']);
    expect(result.severity).toBe('medium');
  });

  it('tat ca rong -> none', () => {
    expect(detectCrisisFromMultiple([null, '']).severity).toBe('none');
  });
});

describe('shouldHardBlockFromPhq', () => {
  it('Q9 >= 1 (crisis=true) -> chan, ke ca diem thap', () => {
    expect(shouldHardBlockFromPhq({ score: 1, crisis: true })).toBe(true);
  });

  it('diem >= 15 -> chan', () => {
    expect(shouldHardBlockFromPhq({ score: 15, crisis: false })).toBe(true);
  });

  it('diem < 15, khong crisis -> khong chan', () => {
    expect(shouldHardBlockFromPhq({ score: 14, crisis: false })).toBe(false);
  });

  it('null/undefined -> khong chan', () => {
    expect(shouldHardBlockFromPhq(null)).toBe(false);
    expect(shouldHardBlockFromPhq(undefined)).toBe(false);
  });
});

describe('keyword lists — chan do ha cap', () => {
  it('mọi keyword deu viet KHONG dau (van khop sau foldDiacritics)', () => {
    // Keyword co dau se khong bao gio duoc match vi input da bi fold truoc.
    for (const list of [HIGH_RISK_KEYWORDS, MEDIUM_RISK_KEYWORDS]) {
      for (const keyword of list) {
        expect(foldDiacritics(keyword)).toBe(keyword.toLowerCase());
      }
    }
  });
});
