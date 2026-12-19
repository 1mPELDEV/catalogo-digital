const express = require("express")
const router = express.Router()
const bcrypt = require("bcrypt")
const mongoose = require("mongoose")
const cloudinary = require("cloudinary").v2

const Admin = require("../models/Admin")
const Loja = require("../models/Loja")
const Interesse = require("../models/Interesse")
const { authFormLimiter } = require("../middlewares/ratelimitMiddleware")

const { uploadEmMemoria } = require("../config/multer")
const { emitirToken: emitirJwt } = require("../utils/emitirToken")

console.log("auth.js: Auth router carregado ")

router.post("/interesse", authFormLimiter, async (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase()
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      return res.status(400).json({ erro: "Informe um e-mail válido" })
    }
    await Interesse.updateOne(
      { email },
      { $setOnInsert: { email, plano: "anual", valor: 200, status: "pendente" } },
      { upsert: true }
    )
    res.status(201).json({ ok: true, mensagem: "Interesse registrado" })
  } catch (err) {
    console.error("Erro ao registrar interesse:", err)
    res.status(500).json({ erro: "Não foi possível registrar seu interesse" })
  }
})

function erroCadastro(mensagem, status) {
  const erro = new Error(mensagem)
  erro.status = status
  return erro
}

function enviarImagemCloudinary(arquivo) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "zipadao-logos",
        allowed_formats: ["jpg", "jpeg", "png", "webp"],
        transformation: [{ width: 1600, height: 1200, crop: "limit" }]
      },
      (erro, resultado) => {
        if (erro) return reject(erro)
        resolve(resultado)
      }
    )
    stream.end(arquivo.buffer)
  })
}

async function removerImagensCloudinary(publicIds) {
  const resultados = await Promise.allSettled(
    publicIds.map(publicId => cloudinary.uploader.destroy(publicId))
  )
  resultados.forEach((resultado, indice) => {
    if (resultado.status === "rejected") {
      console.error("Não foi possível remover imagem de cadastro do Cloudinary:", publicIds[indice])
    }
  })
}

function emitirToken(admin, loja) {
  return emitirJwt({
    _id: admin._id,
    lojaId: loja?._id || admin.lojaId,
    role: admin.role,
    authVersion: admin.authVersion
  })
}

async function recuperarCadastroConcluido(interesse, email, senha) {
  const admin = await Admin.findOne({ email })
  if (!admin || admin.role !== "lojista" || !admin.lojaId) return null
  if (!(await bcrypt.compare(senha, admin.senha))) return null

  const loja = await Loja.findOne({ _id: admin.lojaId, adminId: admin._id })
  if (!loja || interesse.email !== admin.email) return null

  if (interesse.status === "cadastrando") {
    await Interesse.updateOne(
      { _id: interesse._id, status: "cadastrando" },
      { $set: { status: "concluido", concluidoEm: new Date() } }
    )
  }

  return { token: emitirToken(admin, loja), role: admin.role, slug: loja.slug, recuperado: true }
}

router.post(
  "/register",
  authFormLimiter,
  uploadEmMemoria.fields([{ name: "logo", maxCount: 1 }, { name: "banner", maxCount: 1 }]),
  async (req, res) => {
    const imagensEnviadas = []
    let cadastroPersistido = false
    let session

    try {
      const { nomeLoja, senha, whatsapp, corPrimaria } = req.body
      const email = String(req.body.email || "").trim().toLowerCase()
      const nome = typeof nomeLoja === "string" ? nomeLoja.trim() : ""

      if (nome.length < 2 || nome.length > 60) {
        return res.status(400).json({ erro: "O nome da loja deve ter entre 2 e 60 caracteres" })
      }
      if (!/^\S+@\S+\.\S+$/.test(email) || email.length > 254) {
        return res.status(400).json({ erro: "Informe um e-mail válido" })
      }
      if (typeof senha !== "string" || senha.length < 6 || senha.length > 128) {
        return res.status(400).json({ erro: "A senha deve ter entre 6 e 128 caracteres" })
      }
      if (corPrimaria && !/^#[\da-f]{6}$/i.test(corPrimaria)) {
        return res.status(400).json({ erro: "Informe uma cor hexadecimal válida" })
      }

      const slug = nome
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/\s+/g, "-")
        .replace(/[^a-z0-9-]/g, "")

      if (!slug) {
        return res.status(400).json({ erro: "O nome da loja precisa conter letras ou números" })
      }

      const interesseAtual = await Interesse.findOne({ email }).select("email status")
      if (!interesseAtual) {
        return res.status(403).json({ erro: "Este e-mail ainda não tem um pagamento confirmado. Envie seu interesse e aguarde a confirmação." })
      }

      if (["concluido", "cadastrando"].includes(interesseAtual.status)) {
        const recuperacao = await recuperarCadastroConcluido(interesseAtual, email, senha)
        if (recuperacao) return res.json(recuperacao)
        if (interesseAtual.status === "cadastrando") {
          return res.status(409).json({ erro: "Encontramos um cadastro anterior incompleto para este e-mail. Entre em contato com o suporte para concluir a recuperação." })
        }
        return res.status(401).json({ erro: "Não foi possível confirmar este cadastro. Confira o e-mail e a senha." })
      }
      if (interesseAtual.status !== "pago") {
        return res.status(403).json({ erro: "Este e-mail ainda não tem um pagamento confirmado. Envie seu interesse e aguarde a confirmação." })
      }

      const hash = await bcrypt.hash(senha, 10)
      const arquivos = [
        ...(req.files?.logo || []),
        ...(req.files?.banner || [])
      ]
      const imagensPorCampo = {}

      for (const arquivo of arquivos) {
        const resultado = await enviarImagemCloudinary(arquivo)
        imagensEnviadas.push(resultado.public_id)
        const campo = arquivo.fieldname
        imagensPorCampo[campo] = resultado.secure_url
      }

      const planoInicio = new Date()
      const planoExpiraEm = new Date(planoInicio)
      planoExpiraEm.setFullYear(planoExpiraEm.getFullYear() + 1)

      session = await mongoose.startSession()
      let cadastro

      await session.withTransaction(async () => {
        const interesse = await Interesse.findOneAndUpdate(
          { email, status: "pago" },
          { $set: { status: "cadastrando" } },
          { new: true, session }
        )
        if (!interesse) {
          throw erroCadastro("O pagamento ou cadastro deste e-mail foi atualizado. Tente novamente.", 409)
        }

        if (await Admin.exists({ email }).session(session)) {
          throw erroCadastro("Este e-mail já está cadastrado", 409)
        }
        if (await Loja.exists({ slug }).session(session)) {
          throw erroCadastro("Nome da loja já está em uso", 409)
        }

        const loja = new Loja({
          nome,
          slug,
          logo: imagensPorCampo.logo || null,
          banner: imagensPorCampo.banner || null,
          tema: { corPrimaria: corPrimaria || "#0b7030" },
          contato: { whatsapp: whatsapp || "" },
          planoInicio,
          planoExpiraEm,
          features: { catalogo: true, pedidoWhatsapp: true, carrinho: true }
        })
        await loja.save({ session })

        const admin = new Admin({ nome, email, senha: hash, lojaId: loja._id })
        await admin.save({ session })

        loja.adminId = admin._id
        await loja.save({ session })

        interesse.status = "concluido"
        interesse.concluidoEm = new Date()
        await interesse.save({ session })

        cadastro = { admin, loja }
      })

      cadastroPersistido = true
      const token = emitirToken(cadastro.admin, cadastro.loja)
      return res.status(201).json({ token, role: cadastro.admin.role, slug: cadastro.loja.slug })
    } catch (err) {
      console.error("Erro ao cadastrar loja:", err)

      if (err.code === 11000) {
        return res.status(409).json({ erro: "E-mail ou nome de loja já está em uso" })
      }

      if (cadastroPersistido) {
        return res.status(503).json({
          codigo: "CADASTRO_CONCLUIDO_SEM_SESSAO",
          erro: "Sua loja foi criada, mas não foi possível iniciar sua sessão. Envie novamente os mesmos dados para entrar."
        })
      }

      const status = Number.isInteger(err.status) ? err.status : 500
      return res.status(status).json({
        erro: status === 500 ? "Erro no cadastro. Tente novamente." : err.message
      })
    } finally {
      if (session) await session.endSession().catch(err => console.error("Erro ao encerrar sessão MongoDB:", err))
      if (!cadastroPersistido && imagensEnviadas.length) {
        await removerImagensCloudinary(imagensEnviadas)
      }
    }
  }
)

module.exports = router
