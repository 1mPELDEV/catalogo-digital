import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import axios from 'axios'
import './index.css'
import App from './App.jsx'

axios.interceptors.response.use(
  response => response,
  error => {
    const requisicaoAutenticada = Boolean(error.config?.headers?.Authorization)
    const requisicaoLogout = error.config?.url?.includes('/admin/logout')
    if (error.response?.status === 401 && requisicaoAutenticada && !requisicaoLogout) {
      localStorage.removeItem('token')
      localStorage.removeItem('role')
      localStorage.removeItem('slugLoja')
      window.location.replace('/login?sessao=expirada')
    }
    return Promise.reject(error)
  }
)

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
