function incrementarAuthVersion(admin) {
  const atual = admin.authVersion
  admin.authVersion = Number.isSafeInteger(atual) && atual >= 0 ? atual + 1 : 1
  return admin.authVersion
}

module.exports = { incrementarAuthVersion }
