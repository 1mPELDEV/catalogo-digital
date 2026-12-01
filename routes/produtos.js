const express = require('express')
const router = express.Router()

const Produto = require('../models/Produto')
const Loja = require("../models/Loja")
const mongoose = require("mongoose")

const { verificaToken } =
require('../middlewares/authMiddleware')

const { uploadImagem } = require("../middlewares/multerMiddleware")

const LIMITE_MAXIMO_PAGINACAO = 100

function parseInteiroPositivo(valor, nome) {
  if (typeof valor !== "string" || !/^\d+$/.test(valor)) {
    return { erro: `O parâmetro ${nome} deve ser um inteiro positivo` }
  }

  const numero = Number(valor)
  if (!Number.isSafeInteger(numero) || numero <= 0) {
    return { erro: `O parâmetro ${nome} deve ser um inteiro positivo` }
  }

  return { valor: numero }
}

function obterPaginacao(query, limitePadrao) {
  const solicitouPaginacao = query.page !== undefined || query.limit !== undefined
  if (!solicitouPaginacao) return { solicitouPaginacao: false }

  const pagina = query.page === undefined
    ? { valor: 1 }
    : parseInteiroPositivo(query.page, "page")
  if (pagina.erro) return pagina

  const limite = query.limit === undefined
    ? { valor: limitePadrao }
    : parseInteiroPositivo(query.limit, "limit")
  if (limite.erro) return limite

  const limiteAplicado = Math.min(limite.valor, LIMITE_MAXIMO_PAGINACAO)
  const pular = (pagina.valor - 1) * limiteAplicado
  if (!Number.isSafeInteger(pular)) {
    return { erro: "O parâmetro page está fora do intervalo permitido" }
  }

  return {
    solicitouPaginacao: true,
    pagina: pagina.valor,
    limite: limiteAplicado,
    pular
  }
}

function escaparRegex(valor) {
  return valor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function obterFiltrosPublicos(query, lojaId) {
  const filtro = { lojaId }

  if (query.busca !== undefined) {
    if (typeof query.busca !== "string") {
      return { erro: "O parâmetro busca deve ser um texto" }
    }
    const busca = query.busca.trim()
    if (busca) filtro.nome = new RegExp(escaparRegex(busca), "i")
  }

  if (query.categoria !== undefined) {
    if (typeof query.categoria !== "string") {
      return { erro: "O parâmetro categoria deve ser um texto" }
    }
    const categoria = query.categoria.trim()
    if (categoria) filtro.categoria = categoria
  }

  return { filtro }
}

function criarMetadadosPaginacao(pagina, limite, total) {
  const totalPaginas = Math.ceil(total / limite)
  return {
    pagina,
    limite,
    total,
    totalPaginas,
    temProxima: pagina < totalPaginas,
    temAnterior: pagina > 1
  }
}

const ordenacaoCatalogo = { "promocao.ativa": -1, _id: 1 }


// CREATE
router.post('/', verificaToken, uploadImagem, async (req, res) => {
  try {
    if (!req.body.nome || !req.body.preco) {
      return res.status(400).json({ erro: "Nome e preço são obrigatórios" })
    }

    const novoProduto = new Produto({
      nome: req.body.nome,
      preco: Number(req.body.preco),
      descricao: req.body.descricao,
      categoria: req.body.categoria,
      imagem: req.file ? req.file.path : undefined,
      lojaId: req.admin.lojaId,
      promocao: {
        ativa: req.body.promocao_ativa === "true" || req.body.promocao?.ativa || false,
        desconto: Number(req.body.promocao_desconto || req.body.promocao?.desconto || 0)
      }
    })

    if ( !Number.isFinite(novoProduto.preco)  || novoProduto.preco <= 0) {
      return res.status(400).json({ erro: "Preço inválido" })
    }

    if (novoProduto.promocao.ativa && (!Number.isFinite(novoProduto.promocao.desconto)
      || novoProduto.promocao.desconto <= 0 || novoProduto.promocao.desconto >= novoProduto.preco)) {
      return res.status(400).json({ erro: "Desconto inválido" })
    }

    await novoProduto.save()

    res.status(201).json(novoProduto)
  } catch (err) {
    console.log(err)
    res.status(500).json({ erro: "Erro ao criar produto" })
  }
})


// PUBLICO → catálogo
router.get('/:slug', async (req, res) => {

  try {

    const loja = await Loja.findOne({
      slug: req.params.slug
    })

    if (!loja) {
      return res.status(404).json({
        erro: "Loja não encontrada"
      })
    }

    const paginacao = obterPaginacao(req.query, 24)
    if (paginacao.erro) {
      return res.status(400).json({ erro: paginacao.erro })
    }

    const filtros = obterFiltrosPublicos(req.query, loja._id)
    if (filtros.erro) {
      return res.status(400).json({ erro: filtros.erro })
    }

    let consulta = Produto.find(filtros.filtro)
      .select("-lojaId -__v")
      .sort(ordenacaoCatalogo)

    if (!paginacao.solicitouPaginacao) {
      return res.json(await consulta)
    }

    const [produtos, total] = await Promise.all([
      consulta.skip(paginacao.pular).limit(paginacao.limite),
      Produto.countDocuments(filtros.filtro)
    ])

    res.json({
      produtos,
      paginacao: criarMetadadosPaginacao(paginacao.pagina, paginacao.limite, total)
    })

  } catch (err) {

    console.log(err)

    res.status(500).json({
      erro: "Erro ao buscar produtos"
    })

  }

})


// PRIVADO → admin
router.get('/', verificaToken, async (req, res) => {

  try {

    if (!mongoose.isObjectIdOrHexString(req.admin?.lojaId)) {
      return res.status(403).json({ erro: "Acesso negado: loja inválida para este administrador" })
    }

    const filtro = { lojaId: req.admin.lojaId }
    const paginacao = obterPaginacao(req.query, 50)
    if (paginacao.erro) {
      return res.status(400).json({ erro: paginacao.erro })
    }

    let consulta = Produto.find(filtro).sort({ _id: 1 })

    if (!paginacao.solicitouPaginacao) {
      return res.json(await consulta)
    }

    consulta = consulta.skip(paginacao.pular).limit(paginacao.limite)
    const [produtos, total, totalEmPromocao] = await Promise.all([
      consulta,
      Produto.countDocuments(filtro),
      Produto.countDocuments({ ...filtro, "promocao.ativa": true })
    ])

    res.json({
      produtos,
      paginacao: criarMetadadosPaginacao(paginacao.pagina, paginacao.limite, total),
      totais: {
        produtos: total,
        emPromocao: totalEmPromocao
      }
    })

  } catch (err) {

    console.log(err)

    res.status(500).json({
      erro: "Erro ao buscar produtos"
    })

  }

})


// UPDATE
router.put('/:id', verificaToken, uploadImagem, async (req, res) => {
  try {
    const dados = {
      nome: req.body.nome,
      preco: Number(req.body.preco),
      descricao: req.body.descricao,
      categoria: req.body.categoria,
      promocao: {
        ativa: req.body.promocao_ativa === "true" || false,
        desconto: Number(req.body.promocao_desconto || 0)
      }
    }

    if (!Number.isFinite(dados.preco) || dados.preco <= 0) {
      return res.status(400).json({ erro: "Preço inválido" })
    }
    if (dados.promocao.ativa && (!Number.isFinite(dados.promocao.desconto) 
      || dados.promocao.desconto <= 0 || dados.promocao.desconto >= dados.preco)) {
      return res.status(400).json({ erro: "Desconto inválido" })
    }

    if (req.file) {
      dados.imagem = req.file.path
    }

    const produtoAtualizado = await Produto.findOneAndUpdate(
      { _id: req.params.id, lojaId: req.admin.lojaId },
      dados,
      { new: true }
    )

    if (!produtoAtualizado) {
      return res.status(404).json({ erro: "Produto não encontrado" })
    }

    res.json(produtoAtualizado)
  } catch (err) {
    console.log(err)
    res.status(500).json({ erro: "Erro ao atualizar produto" })
  }
})


// DELETE
router.delete('/:id', verificaToken, async (req, res) => {

  try {

      const deletado =
      await Produto.findOneAndDelete({
        _id: req.params.id,
        lojaId: req.admin.lojaId
      })

      if (!deletado) {
        return res.status(404).json({
          erro: "Produto não encontrado"
        })
      }

      res.json({
        mensagem: "Produto deletado"
      })

  } catch (err) {

    console.log(err)

    res.status(500).json({
      erro: "Erro ao deletar produto"
    })

  }

})

module.exports = router
