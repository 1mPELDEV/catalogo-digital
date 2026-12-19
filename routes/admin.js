const express = require('express')
const router = express.Router()
const bcrypt = require("bcrypt")

const Admin = require('../models/Admin')
const Loja = require("../models/Loja")

const loginLimiter = require("../middlewares/ratelimitMiddleware")
const { verificaToken } = require("../middlewares/authMiddleware")
const { emitirToken } = require("../utils/emitirToken")

router.post('/login', loginLimiter,  async (req, res) => {

  try {

    const { email, senha } = req.body

    const admin = await Admin.findOne({ email })

    if (!admin) {
      return res.status(401).json({
        erro: "Credenciais inválidas"
      })
    }

    const senhaCorreta = await bcrypt.compare(
      senha,
      admin.senha
    )

    if (!senhaCorreta) {
      return res.status(401).json({
        erro: "Credenciais inválidas"
      })
    }

    // busca loja apenas se existir lojaId
    let loja = null

    if (admin.lojaId) {
      loja = await Loja.findById(admin.lojaId)
    }

    const token = emitirToken(admin)

    res.json({
      token,
      role: admin.role,
      slug: loja?.slug || null,
      loja: loja?.nome || null
    })

  } catch (erro) {
    console.log(erro)

    res.status(500).json({
      erro: "Erro no servidor"
    })
  }
})

router.post("/logout", verificaToken, async (req, res) => {
  try {
    await Admin.updateOne(
      { _id: req.admin.id, authVersion: req.admin.authVersion },
      { $inc: { authVersion: 1 } }
    )
    return res.status(204).end()
  } catch (err) {
    console.error("Erro ao revogar sessões do administrador:", err)
    return res.status(503).json({ erro: "Não foi possível confirmar o encerramento das sessões" })
  }
})

module.exports = router
