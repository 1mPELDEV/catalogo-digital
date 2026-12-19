const jwt = require("jsonwebtoken")
const mongoose = require("mongoose")
const Admin = require("../models/Admin")

function responderNaoAutorizado(res) {
  return res.status(401).json({ erro: "Token inválido, expirado ou revogado" })
}

async function verificaToken(req, res, next) {
  const authHeader = req.headers.authorization

  if (!authHeader) {
    return res.status(401).json({ erro: "Token não fornecido" })
  }

  const [tipo, token] = authHeader.split(" ")
  if (tipo !== "Bearer" || !token) {
    return res.status(401).json({ erro: "Formato de token inválido" })
  }

  let decoded
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET)
  } catch {
    return responderNaoAutorizado(res)
  }

  if (
    typeof decoded.id !== "string" ||
    !mongoose.Types.ObjectId.isValid(decoded.id) ||
    !Number.isSafeInteger(decoded.authVersion) ||
    decoded.authVersion < 0
  ) {
    return responderNaoAutorizado(res)
  }

  try {
    const admin = await Admin.findById(decoded.id)
      .select("_id authVersion role lojaId email")
      .lean()

    if (!admin) return responderNaoAutorizado(res)

    const lojaToken = decoded.lojaId == null ? null : String(decoded.lojaId)
    const lojaAtual = admin.lojaId == null ? null : String(admin.lojaId)

    if (
      !["master", "lojista"].includes(admin.role) ||
      decoded.authVersion !== admin.authVersion ||
      decoded.role !== admin.role ||
      lojaToken !== lojaAtual ||
      (admin.role === "lojista" && !lojaAtual)
    ) {
      return responderNaoAutorizado(res)
    }

    req.admin = {
      id: String(admin._id),
      role: admin.role,
      authVersion: admin.authVersion,
      lojaId: admin.lojaId || null,
      email: admin.email
    }

    return next()
  } catch (err) {
    console.error("Falha ao validar sessão do administrador:", err)
    return res.status(503).json({ erro: "Não foi possível validar a sessão" })
  }
}

module.exports = { verificaToken }
