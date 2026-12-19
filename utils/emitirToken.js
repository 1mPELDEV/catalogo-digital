const jwt = require("jsonwebtoken")

function emitirToken(admin) {
  if (!admin || !Number.isSafeInteger(admin.authVersion) || admin.authVersion < 0) {
    throw new Error("Administrador sem authVersion válido")
  }

  const payload = {
    id: admin._id,
    role: admin.role,
    authVersion: admin.authVersion
  }

  if (admin.lojaId) payload.lojaId = admin.lojaId

  return jwt.sign(payload, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || "30d"
  })
}

module.exports = { emitirToken }
