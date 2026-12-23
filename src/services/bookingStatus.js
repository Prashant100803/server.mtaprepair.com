// Single source of truth for booking status groups and allowed transitions.
//
// Internally a booking can be in any of the detailed workflow statuses used by the technician /
// live-tracking flow. Customers and admins see six summary statuses, computed here.

export const STATUS_GROUPS = {
  Pending: ['Pending', 'Booking Received', 'REQUESTED', 'RESCHEDULED'],
  Confirmed: [
    'Confirmed', 'Booking Confirmed', 'CONFIRMED',
    'Technician Assigned', 'TECHNICIAN_ASSIGNED',
    'Technician Accepted Booking', 'ACCEPTED'
  ],
  'In Progress': [
    'In Progress', 'EN_ROUTE', 'NEARBY', 'ARRIVED', 'REPAIR_IN_PROGRESS', 'REPAIR_COMPLETED',
    'Technician Started Journey', 'Technician On The Way', 'Technician Nearby', 'Technician Arrived',
    'Repair Inspection Started', 'Repair Estimate Generated', 'Customer Approved Estimate',
    'Repair In Progress', 'Repair Completed', 'Quality Check In Progress', 'Quality Check Completed',
    'Payment Pending'
  ],
  Completed: ['Completed', 'COMPLETED', 'Service Completed', 'Payment Completed', 'PAYMENT_CONFIRMED'],
  Cancelled: ['Cancelled', 'CANCELLED'],
  Rejected: ['Rejected', 'REJECTED']
};

export const DISPLAY_STATUSES = Object.keys(STATUS_GROUPS);

export const groupOf = (status) =>
  DISPLAY_STATUSES.find((g) => STATUS_GROUPS[g].includes(status)) || 'Pending';

export const statusFilter = (group) =>
  STATUS_GROUPS[group] ? { status: { $in: STATUS_GROUPS[group] } } : { status: group };

export const TERMINAL_GROUPS = ['Completed', 'Cancelled', 'Rejected'];

// Admin actions -> canonical stored status + which summary groups the action may start from.
export const ADMIN_ACTIONS = {
  approve: { status: 'Booking Confirmed', from: ['Pending'], notify: 'booking_approved' },
  reject: { status: 'Rejected', from: ['Pending'], notify: 'booking_rejected', needsReason: true },
  start: { status: 'Repair In Progress', from: ['Confirmed'], notify: 'booking_in_progress' },
  complete: { status: 'Service Completed', from: ['In Progress'], notify: 'service_completed' },
  cancel: { status: 'Cancelled', from: ['Pending', 'Confirmed', 'In Progress'], notify: 'booking_cancelled', needsReason: true },
  reschedule: { status: null, from: ['Pending', 'Confirmed'], notify: 'booking_rescheduled' }
};

// Customers may cancel or reschedule only before work has started
export const CUSTOMER_MODIFIABLE_GROUPS = ['Pending', 'Confirmed'];

// Generic transition check for the legacy admin status dropdown (summary group -> summary group)
const ALLOWED_GROUP_TRANSITIONS = {
  Pending: ['Pending', 'Confirmed', 'In Progress', 'Cancelled', 'Rejected'],
  Confirmed: ['Confirmed', 'In Progress', 'Completed', 'Cancelled'],
  'In Progress': ['In Progress', 'Completed', 'Cancelled'],
  Completed: ['Completed'],
  Cancelled: ['Cancelled'],
  Rejected: ['Rejected']
};

export const canTransition = (fromStatus, toStatus) =>
  (ALLOWED_GROUP_TRANSITIONS[groupOf(fromStatus)] || []).includes(groupOf(toStatus));

// A booking holds its appointment slot unless it was cancelled or rejected
export const holdsSlot = (status) => !['Cancelled', 'Rejected'].includes(groupOf(status));
