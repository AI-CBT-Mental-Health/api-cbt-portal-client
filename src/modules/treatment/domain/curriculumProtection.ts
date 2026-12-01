export function enrollmentBlocksDeletion(row: { status: string; progress: number }): boolean {
  return row.status !== 'dropped' || row.progress >= 100;
}

export function sessionProtectsHistory(
  row: { status: string; scheduledAt: string | null },
  now = Date.now(),
): boolean {
  return (
    row.status === 'completed' ||
    (!['cancelled', 'declined', 'no_show'].includes(row.status) &&
      !!row.scheduledAt &&
      new Date(row.scheduledAt).getTime() <= now)
  );
}

export function canReviewEnrollment(row: {
  status: string;
  progress: number;
  counselorId: string | null;
}): boolean {
  return row.status === 'completed' && row.progress === 100 && !!row.counselorId;
}
