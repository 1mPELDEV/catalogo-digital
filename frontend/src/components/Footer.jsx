import { useLocation, Link } from "react-router-dom"
import { useMemo } from "react"
import { useLoja } from "../hooks/useLoja"
import { gerarPaleta } from "../utils/paleta"
import { Store, MessageCircle } from "lucide-react"

const rotasInternas = ["admin", "login", "cadastro", "interesse", "pedido", "master", "welcome"]

function Footer() {
  const location = useLocation()
  const slugAtual = location.pathname.split("/")[1] || null

  let slugSolicitado = null
  if (slugAtual && !rotasInternas.includes(slugAtual)) {
    slugSolicitado = slugAtual
  } else {
    slugSolicitado = localStorage.getItem("slugLoja")
  }

  const loja = useLoja(slugSolicitado)
  const slugDaLoja = slugSolicitado || loja?.slug || null

  const paleta = useMemo(
    () => gerarPaleta(loja?.tema?.corPrimaria),
    [loja?.tema?.corPrimaria]
  )

  const aguardandoLoja = !loja && (
    Boolean(slugSolicitado) ||
    (Boolean(localStorage.getItem("token")) && ["admin", "welcome"].includes(slugAtual))
  )

  if (aguardandoLoja) {
    return (
      <footer aria-label="Carregando informações da loja" aria-busy="true" className="border-t border-slate-200/70 bg-white/75 px-4 py-8 shadow-[0_-8px_28px_rgba(15,23,42,.04)] backdrop-blur-xl sm:px-6">
        <div className="mx-auto max-w-[1100px]">
          <div className="flex flex-wrap items-center justify-between gap-5">
            <div className="flex items-center gap-3">
              <span className="store-chrome-shimmer h-8 w-8 rounded-xl" />
              <span className="store-chrome-shimmer h-4 w-36 rounded-md" />
            </div>
            <div className="flex gap-3">
              <span className="store-chrome-shimmer h-4 w-20 rounded-md" />
              <span className="store-chrome-shimmer h-4 w-16 rounded-md" />
            </div>
          </div>
          <div className="mt-6 border-t border-slate-200/70 pt-5">
            <span className="store-chrome-shimmer mx-auto block h-3 w-48 max-w-full rounded-md" />
          </div>
        </div>
      </footer>
    )
  }

  return (
    //background: paleta.primaria,
    <footer style={{
      background: "red",
      borderTop: `1px solid ${paleta.borda}`,
      fontFamily: "'Inter', -apple-system, sans-serif",
      padding: "32px 24px"
    }}>
      <div style={{ maxWidth: 1100, margin: "0 auto" }}>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 16 }}>

          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {loja?.logo ? (
              <img src={loja.logo} alt={loja.nome} style={{ width: 28, height: 28, borderRadius: "50%", objectFit: "cover", opacity: 0.9 }} />
            ) : (
              <div style={{ width: 28, height: 28, borderRadius: 8, background: paleta.fundoMedio, display: "flex", alignItems: "center", justifyContent: "center" }}>
                <Store size={14} color={paleta.texto} />
              </div>
            )}
            <span style={{ fontSize: 14, fontWeight: 600, color: paleta.texto }}>
              {loja?.nome || "Catálogo Digital"}
            </span>
          </div>

          {slugDaLoja && (
            <div style={{ display: "flex", gap: 20 }}>
              <Link to={`/${slugDaLoja}`} style={{ fontSize: 13, color: paleta.textoSuave, textDecoration: "none" }}>
                Catálogo
              </Link>
              <Link to={`/${slugDaLoja}/pedido`} style={{ fontSize: 13, color: paleta.textoSuave, textDecoration: "none", display: "flex", alignItems: "center", gap: 4 }}>
                <MessageCircle size={12} /> Pedido
              </Link>
            </div>
          )}

        </div>

        <div style={{ borderTop: `1px solid ${paleta.borda}`, marginTop: 24, paddingTop: 20, textAlign: "center" }}>
          <p style={{ fontSize: 12, color: paleta.textoSuave, margin: 0 }}>
            {loja?.nome || "Loja"} © {new Date().getFullYear()} — Todos os direitos reservados.
          </p>
          <p style={{ fontSize: 11, color: paleta.textoSuave, margin: "6px 0 0", opacity: 0.6 }}>
            Powered by Catálogo Digital
          </p>
        </div>

      </div>
    </footer>
  )
}

export default Footer
