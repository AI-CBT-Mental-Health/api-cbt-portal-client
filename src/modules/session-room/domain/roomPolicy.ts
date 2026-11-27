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
  const valid = Number.isFinite(start) && session.durationMin > 0;
  const terminal = ['completed', 'cancelled', 'no-show'].includes(session.status);
  const status =
    closed || terminal
      ? 'closed'
      : valid && ['scheduled', 'in_progress'].includes(session.status) && now.getTime() >= start
        ? 'open'
        : 'scheduled';
  return {
    status,
    canInteract: status === 'open',
    opensAt: valid ? new Date(start).toISOString() : null,
    closesAt: null,
  };
}
