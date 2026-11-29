import { useEffect, useState, type FormEvent, type ReactNode } from 'react'

type Phase = 'check' | 'locked' | 'open'

async function authStatus(): Promise<boolean | null> {
  try {
    const response = await fetch('/api/auth/status', { cache: 'no-store', credentials: 'same-origin' })
    if (!response.ok) return null
    const data = await response.json() as { authenticated?: unknown }
    return typeof data.authenticated === 'boolean' ? data.authenticated : null
  } catch { return null }
}

export default function AuthGate({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('check')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    authStatus().then(status => { if (active) setPhase(status === false ? 'locked' : 'open') })
    return () => { active = false }
  }, [])

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/auth/login', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: code }) })
      if (response.ok) { setCode(''); setPhase('open'); return }
      const data = await response.json().catch(() => ({})) as { error?: string }
      setError(data.error || 'Der Zugangscode ist nicht richtig.')
    } catch { setError('Anmeldung nicht möglich. Der App-Server ist nicht erreichbar.') }
    finally { setBusy(false) }
  }

  if (phase === 'check') return <div className="auth-gate-wait" role="status" aria-label="Anmeldung wird geprüft" />
  if (phase === 'open') return <>{children}</>
  return (
    <main className="auth-gate">
      <section className="auth-gate-card">
        <div className="auth-gate-mark" aria-hidden="true">A</div>
        <span className="overline">DIGITALES FAMILIENARCHIV</span>
        <h1>Aktenwerk</h1>
        <p className="auth-gate-hint">Diese Anwendung ist durch einen Zugangscode geschützt. Ohne Zugangscode bleiben Archiv und API geschlossen.</p>
        {error && <p className="auth-gate-error" role="alert">{error}</p>}
        <form onSubmit={submit}>
          <label className="auth-gate-label" htmlFor="auth-gate-code">Zugangscode</label>
          <input id="auth-gate-code" type="password" autoComplete="current-password" value={code} onChange={event => setCode(event.target.value)} autoFocus required />
          <button className="primary-btn auth-gate-submit" type="submit" disabled={busy || !code}>{busy ? 'Anmeldung …' : 'Anmelden'}</button>
        </form>
      </section>
    </main>
  )
}
