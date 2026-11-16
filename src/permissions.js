export const roleLabels = {
  super_admin: 'Super Admin',
  admin: 'Admin',
  application_user: 'Application User'
};

export const permissionLabels = {
  view_visits: 'View dashboard and all visitor history',
  export_visits: 'Download visitor reports and audit history',
  manage_people: 'Add, edit and bulk upload hosts and fixed recipients',
  manage_settings: 'Manage registration, email, WhatsApp and welcome settings',
  retry_notifications: 'Retry confirmed failed notifications',
  manage_attendance: 'Check in and check out visitors',
  view_photos: 'View private visitor selfies',
  manage_users: 'Manage application users, roles and permissions'
};

const requiresVisitHistory = new Set([
  'export_visits', 'retry_notifications', 'manage_attendance', 'view_photos'
]);
const editableRole = role => role === 'admin' || role === 'application_user';

export function defaultPermissions(role) {
  const result = Object.fromEntries(Object.keys(permissionLabels).map(key => [
    key, role === 'super_admin' ||
      (role === 'admin' && key !== 'manage_users') ||
      (role === 'application_user' && key === 'view_visits')
  ]));
  return {
    ...result,
    register_visitors: result.manage_attendance,
    check_out_visitors: result.manage_attendance
  };
}

export function permissionsFor(role, permissions = {}) {
  const result = defaultPermissions(role);
  if (!editableRole(role)) return result;
  for (const key of Object.keys(result)) {
    if (key !== 'manage_users' && typeof permissions?.[key] === 'boolean') {
      result[key] = permissions[key];
    }
  }
  if (typeof permissions?.manage_attendance === 'boolean') {
    const allowed = permissions.manage_attendance && result.view_visits;
    result.register_visitors = allowed;
    result.check_out_visitors = allowed;
  }
  if (!result.view_visits) {
    for (const key of requiresVisitHistory) result[key] = false;
    result.check_out_visitors = false;
  }
  // Legacy accounts may have had only one action. Keep that access until
  // Super Admin explicitly sets the combined permission.
  result.manage_attendance = result.register_visitors === result.check_out_visitors
    ? result.register_visitors
    : null;
  return result;
}

export function canConfigurePermission(role, key, permissions) {
  if (!editableRole(role) || !Object.hasOwn(permissionLabels, key) || key === 'manage_users') return false;
  if (key === 'manage_attendance' && permissions.manage_attendance === null) return true;
  return !requiresVisitHistory.has(key) || permissions.view_visits === true;
}

export const hasPermission = (user, key) =>
  !!user && (user.role === 'super_admin' || (key !== 'manage_users' && user.permissions?.[key] === true));

export const recoveryUser = () => ({
  id: null,
  name: 'Recovery Administrator',
  email: '',
  role: 'super_admin',
  permissions: defaultPermissions('super_admin'),
  provider: 'password'
});
