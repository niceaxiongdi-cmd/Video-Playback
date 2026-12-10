function isAdministrator(role) {
  return role === 'admin' || role === 'super_admin';
}

exports.isAdministrator = isAdministrator;
