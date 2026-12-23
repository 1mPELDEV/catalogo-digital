const mongoose = require("mongoose")
const Admin = require("../models/Admin")
const BANCOS_AUTORIZADOS = ["catalogo_developer", "db-catalogo"]

async function migrateAuthVersion(AdminModel) {
  const result = await AdminModel.updateMany(
    { authVersion: { $exists: false } },
    { $set: { authVersion: 0 } }
  )
  const pendentes = await AdminModel.countDocuments({ authVersion: { $exists: false } })
  return { modificados: result.modifiedCount, pendentes }
}

function nomeDoBanco(uri) {
  try {
    return decodeURIComponent(new URL(uri).pathname.replace(/^\//, ""))
  } catch {
    return null
  }
}

function validarAlvoMigracao(argumentos, uri) {
  if (!Array.isArray(argumentos) || argumentos.length !== 2 || argumentos[0] !== "--confirm") {
    throw new Error("Migração cancelada: informe exatamente --confirm e o nome autorizado do banco.")
  }

  const bancoConfirmado = argumentos[1]
  if (!BANCOS_AUTORIZADOS.includes(bancoConfirmado)) {
    throw new Error("Migração cancelada: banco não autorizado.")
  }

  const bancoConectado = nomeDoBanco(uri)
  if (bancoConectado !== bancoConfirmado) {
    throw new Error("Migração cancelada: o banco confirmado não corresponde ao banco informado em MONGODB_URI.")
  }

  return bancoConfirmado
}

async function executar() {
  const path = require("node:path")
  require("dotenv").config({ path: path.resolve(__dirname, "../.env"), quiet: true })

  const uri = process.env.MONGODB_URI
  validarAlvoMigracao(process.argv.slice(2), uri)

  await mongoose.connect(uri)
  try {
    const resultado = await migrateAuthVersion(Admin)
    if (resultado.pendentes !== 0) throw new Error("A migração terminou com administradores ainda sem authVersion.")
    console.log(`Migração concluída. Documentos atualizados: ${resultado.modificados}.`)
  } finally {
    await mongoose.disconnect()
  }
}

if (require.main === module) {
  executar().catch(erro => {
    console.error(erro.message)
    process.exitCode = 1
  })
}

module.exports = { migrateAuthVersion, nomeDoBanco, validarAlvoMigracao }
