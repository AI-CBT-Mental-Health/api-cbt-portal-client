/**
 * Stanley-Brown Safety Plan — Provider Guide p.47 + p.135.
 *
 * 6 buoc bat buoc + emergency contact + location. Test trong ky: plan rong,
 * plan du 6 buoc nhung thieu location, va thu tu uu tien escalation.
 */
import { describe, expect, it } from 'vitest';
import {
  SAFETY_PLAN_STEPS,
  buildSafetyPlan,
  calculateSafetyPlanCompletion,
  escalateToEmergency,
  formatHotlineMessage,
  getHotlinesByRegion,
  getHotlinesByType,
  suggestHotlines,
  validateSafetyPlan,
  type Hotline,
  type SafetyPlan,
} from '../../src/modules/safety-plan/domain/safetyPlan.js';

const fullPlan: Omit<SafetyPlan, 'id' | 'clientId' | 'createdAt' | 'updatedAt'> = {
  warningSigns: ['Khong ngu duoc', 'Hay cuc'],
  internalCoping: ['Tho deu'],
  socialDistractions: ['Di dao', 'Xem phim'],
  supportContacts: ['Ban An'],
  professionalContacts: ['BS Hoa - 0900000000'],
  lethalMeans: ['Gui dao vao ban'],
  reasonsToLive: ['Con nho be', 'gia dinh'],
  location: 'Ha Noi',
  emergencyContact: '0900000001',
};

describe('buildSafetyPlan', () => {
  it('tao object day du 6 buoc, mac dinh rong neu thieu', () => {
    const plan = buildSafetyPlan({}, new Date('2026-01-01T00:00:00.000Z'));
    expect(plan.warningSigns).toEqual([]);
    expect(plan.location).toBe('');
    expect(plan.id).toMatch(/^sp-\d+$/);
  });

  it('copy mang — KHONG mutate input (immutability rule)', () => {
    const source = { warningSigns: ['a'], location: 'HN' };
    const plan = buildSafetyPlan(source);
    plan.warningSigns.push('b');
    expect(source.warningSigns).toEqual(['a']);
  });

  it('giu id/clientId/createdAt neu da co', () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    const plan = buildSafetyPlan({ id: 'sp-1', clientId: 'clp-1', createdAt: '2020-01-01' }, now);
    expect(plan.id).toBe('sp-1');
    expect(plan.clientId).toBe('clp-1');
    expect(plan.createdAt).toBe('2020-01-01');
    expect(plan.updatedAt).toBe(now.toISOString());
  });
});

describe('validateSafetyPlan', () => {
  it('plan day du 6 buoc + location + emergency -> valid', () => {
    expect(validateSafetyPlan(buildSafetyPlan(fullPlan)).valid).toBe(true);
  });

  it('plan null -> invalid, bao loi ro rang', () => {
    const result = validateSafetyPlan(null);
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('Plan khong ton tai');
  });

  it('thieu 1 buoc -> bat valid, chi ra dung buoc do', () => {
    const { socialDistractions: _drop, ...rest } = fullPlan;
    const result = validateSafetyPlan(buildSafetyPlan(rest));
    expect(result.valid).toBe(false);
    expect(result.missingSteps).toEqual(['3. Social Distractions']);
  });

  it('plan rong -> thieu ca 6 buoc', () => {
    const result = validateSafetyPlan(buildSafetyPlan({}));
    expect(result.missingSteps).toHaveLength(SAFETY_PLAN_STEPS.length);
  });

  it('du 6 buoc nhung thieu location -> invalid (can cho emergency routing)', () => {
    const result = validateSafetyPlan(buildSafetyPlan({ ...fullPlan, location: '' }));
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('Can nhap vi tri hien tai (cho emergency routing)');
  });

  it('du 6 buoc nhung thieu emergency contact -> invalid', () => {
    const result = validateSafetyPlan(buildSafetyPlan({ ...fullPlan, emergencyContact: '' }));
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('Can nhap so dien thoai khan cap');
  });
});

describe('calculateSafetyPlanCompletion', () => {
  it('null -> 0%', () => {
    expect(calculateSafetyPlanCompletion(null)).toBe(0);
  });

  it('0/6 buoc -> 0%', () => {
    expect(calculateSafetyPlanCompletion(buildSafetyPlan({}))).toBe(0);
  });

  it('3/6 buoc -> 50%', () => {
    expect(calculateSafetyPlanCompletion(buildSafetyPlan({ warningSigns: ['a'], internalCoping: ['b'], socialDistractions: ['c'] }))).toBe(50);
  });

  it('6/6 buoc -> 100%', () => {
    expect(calculateSafetyPlanCompletion(buildSafetyPlan(fullPlan))).toBe(100);
  });

  it('reasonsToLive khong tinh vao ty le (chi 6 buoc Stanley-Brown)', () => {
    const plan = buildSafetyPlan({ reasonsToLive: ['a', 'b', 'c'] });
    expect(calculateSafetyPlanCompletion(plan)).toBe(0);
  });
});

describe('escalateToEmergency', () => {
  it('severity none -> chi tiep tuc workflow', () => {
    const actions = escalateToEmergency('none');
    expect(actions).toHaveLength(1);
    expect(actions[0]?.action).toBe('continue-normal');
  });

  it('severity high -> chan platform + goi 115 + bao supervisor', () => {
    const actions = escalateToEmergency('high');
    const kinds = actions.map((a) => a.action);
    expect(kinds).toContain('show-hotline');
    expect(kinds).toContain('block-platform');
    expect(kinds).toContain('route-emergency');
    expect(kinds).toContain('notify-supervisor');
  });

  it('severity high, chua co safety plan -> them require-safety-plan', () => {
    const actions = escalateToEmergency('high', { hasSafetyPlan: false });
    expect(actions.map((a) => a.action)).toContain('require-safety-plan');
  });

  it('severity high, da co safety plan -> KHONG yeu cau tao lai', () => {
    const actions = escalateToEmergency('high', { hasSafetyPlan: true });
    expect(actions.map((a) => a.action)).not.toContain('require-safety-plan');
  });

  it('severity high + location -> huong dan den co so gan', () => {
    const actions = escalateToEmergency('high', { location: 'Da Nang' });
    expect(actions.some((a) => a.action === 'route-to-nearest' && a.label.includes('Da Nang'))).toBe(true);
  });

  it('severity medium -> uu tien match counselor crisisCompetent', () => {
    const actions = escalateToEmergency('medium');
    expect(actions.map((a) => a.action)).toContain('priority-matching');
    expect(actions.map((a) => a.action)).not.toContain('block-platform');
  });

  it('severity low -> chi monitor + self-care', () => {
    const actions = escalateToEmergency('low');
    expect(actions.map((a) => a.action)).toEqual(['monitor', 'self-care']);
  });

  it('luôn sort theo priority tang dan', () => {
    const actions = escalateToEmergency('high', { location: 'HN' });
    const priorities = actions.map((a) => a.priority);
    expect(priorities).toEqual([...priorities].sort((x, y) => x - y));
  });
});

describe('hotline helpers', () => {
  const hotlines: Hotline[] = [
    { id: 'hotline-115', name: 'Cap cuu 115', phone: '115', type: 'emergency' },
    { id: 'hotline-tong-dai-111', name: 'Tong dai 111', phone: '111', type: 'crisis' },
    { id: 'hotline-19001533', name: 'Tu van tam ly', phone: '1900 1533', type: 'psychological', region: 'Toan quoc' },
    { id: 'hotline-hcm', name: 'BV Mat Tien', phone: '02838293333', type: 'facility', region: 'HCM' },
  ];

  it('loc theo vung, kem hotlines "Toan quoc"', () => {
    expect(getHotlinesByRegion(hotlines, 'HCM').map((h) => h.id)).toEqual([
      'hotline-19001533',
      'hotline-hcm',
    ]);
  });

  it('khong loc vung -> tra ve tat ca (copy, khong mutate input)', () => {
    const all = getHotlinesByRegion(hotlines);
    expect(all).toHaveLength(4);
    all.push({ id: 'x', name: 'x', phone: 'x', type: 'crisis' });
    expect(hotlines).toHaveLength(4);
  });

  it('loc theo loai', () => {
    expect(getHotlinesByType(hotlines, 'facility').map((h) => h.id)).toEqual(['hotline-hcm']);
  });

  it('suggestHotlines uu tien 115 truoc 111', () => {
    expect(suggestHotlines(hotlines).slice(0, 2).map((h) => h.id)).toEqual([
      'hotline-115',
      'hotline-tong-dai-111',
    ]);
  });

  it('suggestHotlines khong trung lap id', () => {
    const ids = suggestHotlines(hotlines, { location: 'HCM' }).map((h) => h.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('formatHotlineMessage toi da 3 dong, co emoji', () => {
    const message = formatHotlineMessage(hotlines);
    expect(message.split('\n')).toHaveLength(3);
    expect(message).toContain('📞');
  });

  it('formatHotlineMessage rong -> chuoi rong', () => {
    expect(formatHotlineMessage([])).toBe('');
  });
});
