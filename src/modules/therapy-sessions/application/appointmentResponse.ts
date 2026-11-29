import { AppError } from '../../../core/errors/AppError.js';

export function appointmentResponseStatus(
  status: string,
  action: 'confirm' | 'decline' | 'cancel',
): 'scheduled' | 'cancelled' {
  if (action === 'confirm' && status === 'proposed') return 'scheduled';
  if (action === 'decline' && status === 'proposed') return 'cancelled';
  if (action === 'cancel' && status === 'scheduled') return 'cancelled';
  throw AppError.validation(
    {},
    'Lịch hẹn đã thay đổi hoặc không còn cho phép thao tác này. Vui lòng tải lại.',
  );
}
