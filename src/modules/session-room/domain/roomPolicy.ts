export interface RoomAppointment {
  status: string;
  scheduledAt: string | null;
  durationMin: number;
}

export interface RoomWindow {
  status: 'scheduled' | 'open' | 'closed';
  canInteract: boolean;
  opensAt: string | null;
  closesAt: string | null;
}

export function resolveRoomWindow(
  session: RoomAppointment,
  now = new Date(),
  closed = false,
): RoomWindow {
  const start = session.scheduledAt ? Date.parse(session.scheduledAt) : NaN;
  const end = start + session.durationMin * 60_000;
  const valid = Number.isFinite(start) && session.durationMin > 0;
  const terminal = ['completed', 'cancelled', 'no-show'].includes(session.status);
  const status =
    closed || terminal || (valid && now.getTime() >= end)
      ? 'closed'
      : valid && ['scheduled', 'in_progress'].includes(session.status) && now.getTime() >= start
        ? 'open'
        : 'scheduled';
  return {
    status,
    canInteract: status === 'open',
    opensAt: valid ? new Date(start).toISOString() : null,
    closesAt: valid ? new Date(end).toISOString() : null,
  };
}
