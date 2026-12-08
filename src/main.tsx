import React from 'react'
import ReactDOM from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import App from './App'
import AuthGate from './AuthGate'
import SharePage from './SharePage'
import './styles.css'

const shared = window.location.pathname.match(/^\/share\/([A-Za-z0-9_-]+)\/?$/)

// Freigabeseiten sollen nie die App-Hülle aus einem Service-Worker-Cache
// bekommen: Sonst verweisen sie nach einem Deployment auf alte, nicht mehr
// vorhandene Dateinamen. Ein alter Worker wird deshalb einmal abgemeldet.
function dropShareServiceWorker() {
  if (!('serviceWorker' in navigator)) return
  const flag = 'aktenwerk-share-sw-reset'
  void navigator.serviceWorker.getRegistrations().then(async registrations => {
    if (!registrations.length) return
    await Promise.all(registrations.map(registration => registration.unregister().catch(() => false)))
    try {
      if (sessionStorage.getItem(flag)) return
      sessionStorage.setItem(flag, '1')
    } catch { return }
    window.location.reload()
  }).catch(() => {})
}

if (shared) dropShareServiceWorker()
else registerSW({ immediate: true })

ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode>
  {shared ? <SharePage token={shared[1]} /> : <AuthGate><App /></AuthGate>}
</React.StrictMode>)
