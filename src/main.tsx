import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import AuthGate from './AuthGate'
import SharePage from './SharePage'
import './styles.css'

const shared = window.location.pathname.match(/^\/share\/([A-Za-z0-9_-]+)\/?$/)
ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode>
  {shared ? <SharePage token={shared[1]} /> : <AuthGate><App /></AuthGate>}
</React.StrictMode>)
