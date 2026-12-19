const mongoose = require("mongoose")
const Admin = require("../models/Admin")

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

async function executar() {
  const path = require("node:path")
  require("dotenv").config({ path: path.resolve(__dirname, "../.env"), quiet: true })

  const uri = process.env.MONGODB_URI
  const confirmado = process.argv.includes("--confirm") && process.argv.includes("catalogo_developer")

  if (!confirmado || nomeDoBanco(uri) !== "catalogo_developer") {
    throw new Error("Migração cancelada: confirme --confirm catalogo_developer e use exclusivamente o banco catalogo_developer fora de produção.")
  }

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

module.exports = { migrateAuthVersion, nomeDoBanco }
