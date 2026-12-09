import { useEffect, useState, type FormEvent } from 'react'
import { Archive, ArrowUpRight, Download, Link2, LoaderCircle, Lock, X } from 'lucide-react'
import { CANDIDATE_STATUS } from './projects'
import { formatExactDate } from './storage'
import { openSharedProject, sharedFileUrl, sharedPreviewUrl, type ShareView, type SharedSource } from './share'

const formatDate = (value: string | null) => value ? new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: 'long', year: 'numeric' }).format(new Date(value)) : ''
const passwordKey = (token: string) => `aktenwerk-share-password:${token}`
function readSharePassword(token: string): string {
  try { return sessionStorage.getItem(passwordKey(token)) || '' } catch { return '' }
}
function storeSharePassword(token: string, value: string): void {
  try {
    if (value) sessionStorage.setItem(passwordKey(token), value)
    else sessionStorage.removeItem(passwordKey(token))
  } catch { /* privater Modus ohne Sitzungsspeicher */ }
}
const formatSize = (bytes: number) => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
const isImage = (asset: { type: string }) => /^image\//i.test(asset.type)

function citationOf(source: SharedSource): string {
  if (source.citation.trim()) return source.citation.trim()
  return [source.title, formatExactDate(source.dateISO) || source.dateLabel || source.year, source.repository, source.collection, source.reference && `Signatur ${source.reference}`, source.folio, source.sourceUrl, `Aktenwerk ${source.code}`].filter(Boolean).join(', ')
}

type Lightbox = { src: string; name: string; title: string }

export default function SharePage({ token }: { token: string }) {
  const [phase, setPhase] = useState<'loading' | 'password' | 'open' | 'error'>('loading')
  const [view, setView] = useState<ShareView | null>(null)
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [lightbox, setLightbox] = useState<Lightbox | null>(null)

  async function load(value = '') {
    try {
      const shared = await openSharedProject(token, value)
      storeSharePassword(token, value)
      setView(shared); setPhase('open'); setError('')
    } catch (failure) {
      const reason = failure as Error & { passwordRequired?: boolean; status?: number }
      if (reason.passwordRequired || reason.status === 401) {
        storeSharePassword(token, '')
        setPhase('password'); setError(value ? reason.message : '')
      } else { setError(reason.message); setPhase('error') }
    }
  }
  useEffect(() => { void load(readSharePassword(token)) }, [token])
  useEffect(() => {
    if (!view) return
    const previous = document.title
    document.title = `${view.project.name || 'Projektskizze'} · ${view.project.code || 'Aktenwerk'}`
    return () => { document.title = previous }
  }, [view])
  useEffect(() => {
    if (!lightbox) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setLightbox(null) }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [lightbox])

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    try { await load(password) }
    finally { setBusy(false) }
  }

  if (phase === 'loading') return <div className="share-page"><div className="share-loading"><LoaderCircle className="spin" size={24} /> Freigabe wird geladen …</div></div>
  if (phase === 'error') return <div className="share-page"><div className="share-card share-centered"><Archive size={30} /><h1>Freigabe nicht verfügbar</h1><p>{error || 'Dieser Link ist ungültig.'}</p><button className="secondary-btn" onClick={() => { setPhase('loading'); void load('') }}>Erneut versuchen</button></div></div>
  if (phase === 'password' || !view) return <div className="share-page">
    <div className="share-card share-centered">
      <Lock size={28} />
      <span className="overline">GESCHÜTZTE FREIGABE</span>
      <h1>Freigabe öffnen</h1>
      <p>Für diesen Link ist ein Passwort nötig. Es wurde beim Erstellen der Freigabe vergeben und ist nicht der Zugangscode des Archivs.</p>
      {error && <p className="share-error" role="alert">{error}</p>}
      <form onSubmit={submit} className="share-password">
        <label htmlFor="share-password">Passwort</label>
        <input id="share-password" type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} autoFocus required />
        <button className="primary-btn" type="submit" disabled={busy || !password}>{busy ? 'Wird geprüft …' : 'Freigabe ansehen'}</button>
        <small>Das Passwort bleibt für diesen Tab gespeichert; der Link selbst enthält es nicht.</small>
      </form>
    </div>
  </div>

  const { project, settings } = view
  const sources = view.sources || []
  const notes = (project.notes || []).filter(note => note.shared && note.text.trim())
  const candidates = project.candidates || []
  const linkedSource = (documentId: string) => sources.find(source => source.id === documentId)
  return <div className="share-page">
    <header className="share-header">
      <div className="share-brand"><Archive size={20} /> aktenwerk<span>.</span></div>
      <span className="overline">GETEILTE PROJEKTAKTE</span>
    </header>
    <main className="share-shell">
      <section className="share-card">
        <span className="overline accent">{project.code} · PROJEKT</span>
        <h1>{project.name}</h1>
        <p className="share-meta">Geteilt als „{view.share.label}“ · Stand {formatDate(project.updatedAt)}{view.share.expiresAt ? ` · Link gültig bis ${formatDate(view.share.expiresAt)}` : ''}</p>
        <div className="share-question"><span className="overline">FRAGESTELLUNG</span><p>{project.question || 'Noch keine Fragestellung hinterlegt.'}</p></div>
        {settings.showNotes && notes.length > 0 && <div className="share-note"><span className="overline">NOTIZEN</span>{notes.map(note => <p key={note.id}>{note.text}</p>)}</div>}
      </section>

      <section className="share-card">
        <div className="share-section-head"><span className="overline">MÖGLICHE QUELLEN</span><small>{candidates.length} Kandidaten</small></div>
        {candidates.length ? <div className="share-candidates">{candidates.map(candidate => {
          const source = enabled(settings.showSources) && candidate.documentId ? linkedSource(candidate.documentId) : undefined
          return <article className="share-candidate" key={candidate.code}>
            <div className="share-candidate-head"><strong>{candidate.code}</strong><span className={`share-status share-status-${candidate.status}`}>{CANDIDATE_STATUS[candidate.status]}</span></div>
            <h2>{candidate.title || 'Ohne Bezeichnung'}</h2>
            <p className="share-candidate-meta">{[candidate.kind, candidate.dateLabel, settings.showProvenance && candidate.place, settings.showProvenance && candidate.repository, settings.showProvenance && candidate.reference].filter(Boolean).join(' · ')}</p>
            {settings.showProvenance && candidate.url && <a className="share-link" href={candidate.url} target="_blank" rel="noreferrer noopener">Online-Fundstelle <ArrowUpRight size={13} /></a>}
            {settings.showCandidateNotes && candidate.note && <p className="share-candidate-note">{candidate.note}</p>}
            {source && <div className="share-linked"><Link2 size={14} /><span>Verknüpft mit {source.code} · {source.title}</span></div>}
          </article>
        })}</div> : <p className="share-empty">Für dieses Projekt sind noch keine Quellen vorgemerkt.</p>}
      </section>

      {settings.showSources && sources.length > 0 && <section className="share-card">
        <div className="share-section-head"><span className="overline">VERKNÜPFTE QUELLEN</span><small>{sources.length} erfasst</small></div>
        <div className="share-sources">{sources.map(source => {
          const images = (source.assets || []).filter(isImage)
          return <article className="share-source" key={source.id}>
            <span className="overline">{source.code}</span>
            <h2>{source.title}</h2>
            <p className="share-citation">{citationOf(source)}</p>
            {source.summary && <p className="share-source-summary">{source.summary}</p>}
            {images.length > 0 && <div className="share-gallery" aria-label={`Abbildungen zu ${source.code}`}>
              {images.map(asset => {
                const src = sharedPreviewUrl(view, token, source, asset.id, asset.name)
                return <button key={asset.id} type="button" className="share-thumb" onClick={() => setLightbox({ src, name: asset.name, title: `${source.code} · ${source.title}` })} aria-label={`${asset.name} in voller Größe ansehen`}>
                  <img src={src} alt={`${source.title} – ${asset.name}`} loading="lazy" />
                  <span>{asset.name}</span>
                </button>
              })}
            </div>}
            {settings.allowDownloads && source.assets?.length ? <div className="share-downloads">{source.assets.map(asset => <a key={asset.id} className="share-download" href={sharedFileUrl(view, token, source, asset.id, asset.name)} download={asset.name}><Download size={14} /> {asset.name} <small>{formatSize(asset.size)}</small></a>)}</div> : null}
          </article>
        })}</div>
      </section>}

      <footer className="share-footer">Diese Ansicht ist eine lesende Freigabe aus Aktenwerk. Änderungen sind hier nicht möglich.</footer>
    </main>

    {lightbox && <div className="share-lightbox" role="dialog" aria-modal="true" aria-label={lightbox.name} onClick={() => setLightbox(null)}>
      <button type="button" className="share-lightbox-close" autoFocus onClick={() => setLightbox(null)} aria-label="Vorschau schließen"><X size={18} /></button>
      <figure onClick={event => event.stopPropagation()}>
        <img src={lightbox.src} alt={lightbox.name} />
        <figcaption>{lightbox.title} · {lightbox.name}</figcaption>
      </figure>
    </div>}
  </div>
}

function enabled(value: boolean | undefined): boolean { return value !== false }
