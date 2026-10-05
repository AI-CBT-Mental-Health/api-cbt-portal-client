/**
 * Safety Plan domain logic — Stanley-Brown Safety Plan (6 buoc)
 * theo Provider Guide p.47 + p.135.
 *
 * Pure module: KHONG import TypeORM/Express. Hotline data duoc inject tu
 * tang infrastructure de giu domain thuan kiet.
 */

export type CrisisSeverity = 'none' | 'low' | 'medium' | 'high';

export interface SafetyPlan {
  id?: string;
  clientId?: string;
  createdAt?: string;
  updatedAt?: string;
  /** Buoc 1 */
  warningSigns: string[];
  /** Buoc 2 */
  internalCoping: string[];
  /** Buoc 3 */
  socialDistractions: string[];
  /** Buoc 4 */
  supportContacts: string[];
  /** Buoc 5 */
  professionalContacts: string[];
  /** Buoc 6 */
  lethalMeans: string[];
  reasonsToLive: string[];
  location: string;
  emergencyContact: string;
}

export type SafetyPlanInput = Partial<SafetyPlan>;

export const SAFETY_PLAN_STEPS = [
  { key: 'warningSigns', label: '1. Warning Signs' },
  { key: 'internalCoping', label: '2. Internal Coping' },
  { key: 'socialDistractions', label: '3. Social Distractions' },
  { key: 'supportContacts', label: '4. Support Contacts' },
  { key: 'professionalContacts', label: '5. Professional Contacts' },
  { key: 'lethalMeans', label: '6. Lethal Means' },
] as const satisfies ReadonlyArray<{ key: keyof SafetyPlan; label: string }>;

/** Tao Safety Plan object tu input — bat bien, khong mutate input. */
export function buildSafetyPlan(input: SafetyPlanInput, now: Date = new Date()): SafetyPlan {
  const timestamp = now.toISOString();
  return {
    id: input.id ?? `sp-${now.getTime()}`,
    clientId: input.clientId,
    createdAt: input.createdAt ?? timestamp,
    updatedAt: timestamp,
    warningSigns: [...(input.warningSigns ?? [])],
    internalCoping: [...(input.internalCoping ?? [])],
    socialDistractions: [...(input.socialDistractions ?? [])],
    supportContacts: [...(input.supportContacts ?? [])],
    professionalContacts: [...(input.professionalContacts ?? [])],
    lethalMeans: [...(input.lethalMeans ?? [])],
    reasonsToLive: [...(input.reasonsToLive ?? [])],
    location: input.location ?? '',
    emergencyContact: input.emergencyContact ?? '',
  };
}

export interface SafetyPlanValidation {
  valid: boolean;
  missingSteps: string[];
  errors: string[];
}

/** Kiem tra plan da du 6 buoc + emergency contact + location. */
export function validateSafetyPlan(plan: SafetyPlan | null | undefined): SafetyPlanValidation {
  if (!plan) {
    return { valid: false, missingSteps: [], errors: ['Plan khong ton tai'] };
  }

  const missingSteps: string[] = [];
  const errors: string[] = [];

  for (const step of SAFETY_PLAN_STEPS) {
    const value = plan[step.key];
    if (!Array.isArray(value) || value.length === 0) {
      missingSteps.push(step.label);
    }
  }

  if (!plan.emergencyContact) {
    errors.push('Can nhap so dien thoai khan cap');
  }
  if (!plan.location) {
    errors.push('Can nhap vi tri hien tai (cho emergency routing)');
  }

  return {
    valid: missingSteps.length === 0 && errors.length === 0,
    missingSteps,
    errors,
  };
}

/** Ty le hoan thanh 0-100 (6 buoc, moi buoc 1 diem). */
export function calculateSafetyPlanCompletion(plan: SafetyPlan | null | undefined): number {
  if (!plan) return 0;
  const filled = SAFETY_PLAN_STEPS.filter((step) => {
    const value = plan[step.key];
    return Array.isArray(value) && value.length > 0;
  }).length;
  return Math.round((filled / SAFETY_PLAN_STEPS.length) * 100);
}

export interface EscalationAction {
  action: string;
  priority: number;
  label: string;
  contact?: string;
}

export interface EscalationContext {
  phq9Score?: number;
  hasSafetyPlan?: boolean;
  location?: string;
  language?: string;
}

/**
 * Routing logic khi phat hien crisis.
 * Tra ve danh sach action da sort theo priority.
 */
export function escalateToEmergency(
  severity: CrisisSeverity,
  context: EscalationContext = {},
): EscalationAction[] {
  const actions: EscalationAction[] = [];

  if (severity === 'high') {
    actions.push(
      {
        action: 'show-hotline',
        priority: 1,
        label: 'Hien thi duong day nong khan cap (111, 115)',
        contact: '111',
      },
      { action: 'block-platform', priority: 2, label: 'Tam khoa cac tinh nang chat/intake' },
      {
        action: 'route-emergency',
        priority: 3,
        label: 'Huong dan goi 115 cap cuu y te',
        contact: '115',
      },
      {
        action: 'notify-supervisor',
        priority: 4,
        label: 'Thong bao cho supervisor + admin (audit trail)',
      },
    );
    if (!context.hasSafetyPlan) {
      actions.push({
        action: 'require-safety-plan',
        priority: 5,
        label: 'Yeu cau tao Safety Plan truoc khi tiep tuc',
      });
    }
    if (context.location) {
      actions.push({
        action: 'route-to-nearest',
        priority: 6,
        label: `Huong dan den co so y te gan ${context.location}`,
      });
    }
  } else if (severity === 'medium') {
    actions.push(
      {
        action: 'show-hotline',
        priority: 1,
        label: 'Hien thi duong day tu van tam ly',
        contact: '1900 1533',
      },
      {
        action: 'priority-matching',
        priority: 2,
        label:
          'Match voi counselor co crisisCompetent=true va maxSeverity >= moderately-severe',
      },
      {
        action: 'frequent-checkins',
        priority: 3,
        label: 'Tang tan suat check-in (3 lan/tuan)',
      },
    );
    if (!context.hasSafetyPlan) {
      actions.push({
        action: 'require-safety-plan',
        priority: 4,
        label: 'Khuyen nghi tao Safety Plan',
      });
    }
  } else if (severity === 'low') {
    actions.push(
      { action: 'monitor', priority: 1, label: 'Tiep tuc theo doi, them check-in sau 1 tuan' },
      {
        action: 'self-care',
        priority: 2,
        label: 'Khuyen nghi bai tap self-care (Mood Monitoring, Activities)',
      },
    );
  } else {
    actions.push({
      action: 'continue-normal',
      priority: 1,
      label: 'Tiep tuc workflow binh thuong',
    });
  }

  return [...actions].sort((a, b) => a.priority - b.priority);
}

export interface Hotline {
  id: string;
  name: string;
  phone: string;
  type: 'crisis' | 'emergency' | 'psychological' | 'facility' | 'text';
  region?: string;
  available24h?: boolean;
  languages?: string[];
}

export function getHotlinesByRegion(hotlines: readonly Hotline[], region?: string): Hotline[] {
  if (!region) return [...hotlines];
  return hotlines.filter((h) => h.region === region || h.region === 'Toan quoc');
}

export function getHotlinesByType(hotlines: readonly Hotline[], type: Hotline['type']): Hotline[] {
  return hotlines.filter((h) => h.type === type);
}

/**
 * Uu tien 115 (emergency) -> 111 (crisis) -> regional psychological.
 * Dung hotline data tu DB/JSON, khong hardcode.
 */
export function suggestHotlines(
  hotlines: readonly Hotline[],
  context: EscalationContext = {},
): Hotline[] {
  const suggested: Hotline[] = [];
  const emergency = hotlines.find((h) => h.id === 'hotline-115');
  const crisis = hotlines.find((h) => h.id === 'hotline-tong-dai-111');
  if (emergency) suggested.push(emergency);
  if (crisis) suggested.push(crisis);
  for (const hotline of getHotlinesByRegion(hotlines, context.location)) {
    if (!suggested.some((s) => s.id === hotline.id)) suggested.push(hotline);
  }
  return suggested;
}

/** Format danh sach hotline cho UI (toi da 3). */
export function formatHotlineMessage(hotlines: readonly Hotline[]): string {
  if (hotlines.length === 0) return '';
  return hotlines
    .slice(0, 3)
    .map((h) => `📞 ${h.name}: ${h.phone}`)
    .join('\n');
}
