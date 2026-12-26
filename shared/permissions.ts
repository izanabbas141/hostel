/** Who may do what. The server enforces this; the dashboard only uses it to hide what would be refused. */
export const ROLES = ['owner', 'manager', 'accountant', 'warden', 'resident'] as const;
export type Role = (typeof ROLES)[number];

const MATRIX = {
  'users.manage': ['owner'],
  'settings.manage': ['owner'],
  'audit.read': ['owner'],
  'backups.manage': ['owner'],
  'dashboard.read': ['owner', 'manager', 'accountant', 'warden'],
  'units.read': ['owner', 'manager', 'accountant', 'warden'],
  'units.write': ['owner', 'manager'],
  'students.read': ['owner', 'manager', 'accountant', 'warden'],
  'students.write': ['owner', 'manager'],
  'bookings.read': ['owner', 'manager', 'accountant', 'warden'],
  'bookings.write': ['owner', 'manager'],
  'dues.read': ['owner', 'manager', 'accountant', 'warden'],
  'fees.read': ['owner', 'manager', 'accountant'],
  'fees.write': ['owner', 'manager', 'accountant'],
  /** Reversals, discounts and cancellations: staff ask, the owner decides. */
  'approvals.request': ['owner', 'manager', 'accountant'],
  'approvals.decide': ['owner'],
  /** A resident's own invoices and receipts. */
  'own.read': ['resident'],
  'inquiries.read': ['owner', 'manager', 'warden'],
  'inquiries.write': ['owner', 'manager', 'warden'],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof MATRIX;
export const PERMISSIONS = Object.keys(MATRIX) as Permission[];
export const can = (role: Role, permission: Permission) =>
  (MATRIX[permission] as readonly Role[]).includes(role);
export const permissionsFor = (role: Role) => PERMISSIONS.filter((p) => can(role, p));

/** These roles must use an authenticator app. */
export const requiresAuthenticator = (role: Role) => role === 'owner' || role === 'accountant';
