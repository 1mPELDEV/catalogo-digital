const { test, beforeEach, afterEach } = require("node:test")
const assert = require("node:assert/strict")
const jwt = require("jsonwebtoken")
const bcrypt = require("bcrypt")
const mongoose = require("mongoose")
const Admin = require("../models/Admin")
const Loja = require("../models/Loja")
const { verificaToken } = require("../middlewares/authMiddleware")
const { emitirToken } = require("../utils/emitirToken")
const { incrementarAuthVersion } = require("../utils/authVersion")
const { migrateAuthVersion, validarAlvoMigracao } = require("../scripts/migrate-auth-version")
const adminRoutes = require("../routes/admin")
const lojaRoutes = require("../routes/loja")

const testSecret = "auth-version-test-secret"
const lojaId = new mongoose.Types.ObjectId()
const adminId = new mongoose.Types.ObjectId()
let findByIdOriginal
let updateOneOriginal
let findOneOriginal
let lojaFindByIdOriginal
let lojaFindOneOriginal
let lojaFindOneAndUpdateOriginal

beforeEach(() => {
  process.env.JWT_SECRET = testSecret
  findByIdOriginal = Admin.findById
  updateOneOriginal = Admin.updateOne
  findOneOriginal = Admin.findOne
  lojaFindByIdOriginal = Loja.findById
  lojaFindOneOriginal = Loja.findOne
  lojaFindOneAndUpdateOriginal = Loja.findOneAndUpdate
})

afterEach(() => {
  Admin.findById = findByIdOriginal
  Admin.updateOne = updateOneOriginal
  Admin.findOne = findOneOriginal
  Loja.findById = lojaFindByIdOriginal
  Loja.findOne = lojaFindOneOriginal
  Loja.findOneAndUpdate = lojaFindOneAndUpdateOriginal
})

function criarAdmin(overrides = {}) {
  return {
    _id: adminId,
    authVersion: 0,
    role: "lojista",
    lojaId,
    email: "lojista@example.test",
    ...overrides
  }
}

function token(payload = {}) {
  return jwt.sign({ id: String(adminId), authVersion: 0, role: "lojista", lojaId: String(lojaId), ...payload }, testSecret, { expiresIn: "1h" })
}

async function chamarMiddleware(jwtToken, registro, erroBanco) {
  Admin.findById = () => ({
    select() { return this },
    async lean() {
      if (erroBanco) throw erroBanco
      return registro
    }
  })

  const req = { headers: { authorization: `Bearer ${jwtToken}` } }
  const resultado = { statusCode: null, body: null }
  const res = {
    status(code) { resultado.statusCode = code; return this },
    json(body) { resultado.body = body; return this }
  }
  let chamouNext = false
  await verificaToken(req, res, () => { chamouNext = true })
  return { req, resultado, chamouNext }
}

test("schema aplica authVersion 0 a novos administradores", () => {
  const master = new Admin({ nome: "Master", email: "master@example.test", senha: "hash", role: "master" })
  const lojista = new Admin({ nome: "Loja", email: "loja@example.test", senha: "hash", lojaId })
  assert.equal(master.authVersion, 0)
  assert.equal(lojista.authVersion, 0)
})

test("emissão inclui authVersion e omite lojaId para master sem loja", () => {
  const encoded = emitirToken({ _id: adminId, role: "master", authVersion: 3 })
  const payload = jwt.verify(encoded, testSecret)
  assert.equal(payload.authVersion, 3)
  assert.equal(payload.role, "master")
  assert.equal(payload.id, String(adminId))
  assert.equal(Object.hasOwn(payload, "lojaId"), false)
})

test("login emite token atualizado para lojista e master", async () => {
  const rotaLogin = adminRoutes.stack.find(layer => layer.route?.path === "/login")?.route
  assert.ok(rotaLogin)
  const handler = rotaLogin.stack.at(-1).handle
  const senhaHash = await bcrypt.hash("senha-teste", 4)

  for (const admin of [
    { _id: adminId, email: "lojista@example.test", senha: senhaHash, role: "lojista", lojaId, authVersion: 2 },
    { _id: adminId, email: "master@example.test", senha: senhaHash, role: "master", authVersion: 5 }
  ]) {
    Admin.findOne = async () => admin
    Loja.findById = async () => ({ slug: "loja-teste", nome: "Loja teste" })
    const resultado = { statusCode: 200, body: null }
    const res = {
      status(code) { resultado.statusCode = code; return this },
      json(body) { resultado.body = body; return this }
    }
    await handler({ body: { email: admin.email, senha: "senha-teste" } }, res)

    const payload = jwt.verify(resultado.body.token, testSecret)
    assert.equal(payload.authVersion, admin.authVersion)
    assert.equal(payload.role, admin.role)
    if (admin.role === "lojista") assert.equal(String(payload.lojaId), String(lojaId))
    else assert.equal(Object.hasOwn(payload, "lojaId"), false)
  }
})

test("middleware aceita lojista válido e master sem lojaId", async () => {
  const lojista = await chamarMiddleware(token(), criarAdmin())
  assert.equal(lojista.chamouNext, true)
  assert.equal(lojista.req.admin.lojaId.toString(), String(lojaId))

  const masterToken = jwt.sign({ id: String(adminId), authVersion: 0, role: "master" }, testSecret, { expiresIn: "1h" })
  const master = await chamarMiddleware(masterToken, criarAdmin({ role: "master", lojaId: null }))
  assert.equal(master.chamouNext, true)
  assert.equal(master.req.admin.lojaId, null)
})

test("middleware rejeita JWT expirado e JWT legado sem authVersion", async () => {
  const expirado = jwt.sign({ id: String(adminId), authVersion: 0, role: "lojista", lojaId: String(lojaId), exp: Math.floor(Date.now() / 1000) - 60 }, testSecret)
  const semVersao = jwt.sign({ id: String(adminId), role: "lojista", lojaId: String(lojaId) }, testSecret)

  assert.equal((await chamarMiddleware(expirado, criarAdmin())).resultado.statusCode, 401)
  assert.equal((await chamarMiddleware(semVersao, criarAdmin())).resultado.statusCode, 401)
})

test("middleware rejeita versão, role ou loja divergentes do banco", async () => {
  assert.equal((await chamarMiddleware(token(), criarAdmin({ authVersion: 1 }))).resultado.statusCode, 401)
  assert.equal((await chamarMiddleware(token(), criarAdmin({ role: "master" }))).resultado.statusCode, 401)
  assert.equal((await chamarMiddleware(token(), criarAdmin({ lojaId: new mongoose.Types.ObjectId() }))).resultado.statusCode, 401)
})

test("middleware rejeita administrador removido e falha fechado se MongoDB falhar", async () => {
  assert.equal((await chamarMiddleware(token(), null)).resultado.statusCode, 401)
  const consoleErrorOriginal = console.error
  console.error = () => {}
  try {
    assert.equal((await chamarMiddleware(token(), null, new Error("banco indisponível"))).resultado.statusCode, 503)
  } finally {
    console.error = consoleErrorOriginal
  }
})

test("logout incrementa authVersion e invalida os tokens de todas as sessões", async () => {
  let versaoAtual = 0
  const rotaLogout = adminRoutes.stack.find(layer => layer.route?.path === "/logout")?.route
  assert.ok(rotaLogout)
  const handler = rotaLogout.stack.at(-1).handle
  Admin.updateOne = async (filtro, atualizacao) => {
    assert.equal(filtro.authVersion, versaoAtual)
    versaoAtual += atualizacao.$inc.authVersion
    return { modifiedCount: 1 }
  }

  const resultado = { statusCode: null, ended: false }
  const res = {
    status(code) { resultado.statusCode = code; return this },
    end() { resultado.ended = true; return this },
    json(body) { resultado.body = body; return this }
  }
  await handler({ admin: { id: String(adminId), authVersion: 0 } }, res)
  assert.equal(resultado.statusCode, 204)
  assert.equal(resultado.ended, true)

  const rejeitado = await chamarMiddleware(token(), criarAdmin({ authVersion: versaoAtual }))
  assert.equal(rejeitado.resultado.statusCode, 401)
})

test("troca efetiva de senha incrementa a versão de sessão", () => {
  const admin = { authVersion: 2 }
  assert.equal(incrementarAuthVersion(admin), 3)
  assert.equal(incrementarAuthVersion({}), 1)
})

test("rota de alteração de senha revoga tokens antigos e devolve token atualizado", async () => {
  const senhaHash = await bcrypt.hash("senha-antiga", 4)
  const admin = {
    _id: adminId,
    email: "lojista@example.test",
    role: "lojista",
    lojaId,
    authVersion: 2,
    senha: senhaHash,
    async save() {}
  }
  const tokenAntigo = emitirToken(admin)
  Admin.findById = async () => admin
  Loja.findOne = () => ({ select: async () => ({ _id: lojaId }) })
  Loja.findOneAndUpdate = async () => ({ toObject: () => ({ slug: "loja-teste" }) })

  const rotaPutLoja = lojaRoutes.stack.find(layer => layer.route?.path === "/" && layer.route.methods.put)?.route
  assert.ok(rotaPutLoja)
  const handler = rotaPutLoja.stack.at(-1).handle
  const resultado = { statusCode: 200, body: null }
  const res = {
    status(code) { resultado.statusCode = code; return this },
    json(body) { resultado.body = body; return this }
  }
  await handler({ admin: { id: String(adminId) }, body: { senhaAtual: "senha-antiga", senha: "senha-nova" } }, res)

  assert.equal(admin.authVersion, 3)
  const tokenNovo = jwt.verify(resultado.body.token, testSecret)
  assert.equal(tokenNovo.authVersion, 3)
  assert.equal((await chamarMiddleware(tokenAntigo, criarAdmin({ authVersion: 3 }))).resultado.statusCode, 401)
  assert.equal((await chamarMiddleware(resultado.body.token, criarAdmin({ authVersion: 3 }))).chamouNext, true)
})

test("migração define zero apenas onde authVersion está ausente e é idempotente", async () => {
  const documentos = [{ email: "a" }, { email: "b", authVersion: 4 }]
  const modeloFalso = {
    async updateMany(filtro, atualizacao) {
      let modifiedCount = 0
      for (const doc of documentos) {
        if (filtro.authVersion.$exists === false && !Object.hasOwn(doc, "authVersion")) {
          doc.authVersion = atualizacao.$set.authVersion
          modifiedCount += 1
        }
      }
      return { modifiedCount }
    },
    async countDocuments(filtro) {
      return documentos.filter(doc => filtro.authVersion.$exists === false && !Object.hasOwn(doc, "authVersion")).length
    }
  }

  const primeiro = await migrateAuthVersion(modeloFalso)
  const segundo = await migrateAuthVersion(modeloFalso)
  assert.deepEqual(primeiro, { modificados: 1, pendentes: 0 })
  assert.deepEqual(segundo, { modificados: 0, pendentes: 0 })
  assert.equal(documentos[1].authVersion, 4)
})

test("migração aceita confirmação explícita para cada banco autorizado", () => {
  assert.equal(
    validarAlvoMigracao(["--confirm", "catalogo_developer"], "mongodb://usuario:senha@localhost:27017/catalogo_developer"),
    "catalogo_developer"
  )
  assert.equal(
    validarAlvoMigracao(["--confirm", "db-catalogo"], "mongodb://usuario:senha@localhost:27017/db-catalogo"),
    "db-catalogo"
  )
})

test("migração cancela banco confirmado divergente da MONGODB_URI", () => {
  assert.throws(
    () => validarAlvoMigracao(["--confirm", "catalogo_developer"], "mongodb://localhost:27017/db-catalogo"),
    /não corresponde/
  )
})

test("migração cancela nome de banco não autorizado", () => {
  assert.throws(
    () => validarAlvoMigracao(["--confirm", "outro-banco"], "mongodb://localhost:27017/outro-banco"),
    /não autorizado/
  )
})

test("migração exige --confirm e exatamente um nome de banco", () => {
  const uri = "mongodb://localhost:27017/catalogo_developer"
  assert.throws(() => validarAlvoMigracao(["catalogo_developer"], uri), /exatamente --confirm/)
  assert.throws(() => validarAlvoMigracao(["--confirm"], uri), /exatamente --confirm/)
  assert.throws(() => validarAlvoMigracao(["--confirm", "catalogo_developer", "extra"], uri), /exatamente --confirm/)
})
