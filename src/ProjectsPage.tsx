import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, ArrowUpRight, Check, Copy, Download, FolderKanban, Link2, Plus, Search, Share2, Trash2, Unlink } from 'lucide-react'
import type { ArchiveDocument, IdFormat } from './storage'
import { formatCode } from './storage'
import type { CandidateStatus, Project } from './projects'
import { CANDIDATE_KINDS, CANDIDATE_STATUS, linkCandidate, normalizeCandidate, normalizeProject, projectStats } from './projects'
import { newId } from './identity'
import { createProjectShare, expiryDate, listProjectShares, revokeProjectShare, shareUrl, SHARE_SETTING_LABELS, type ShareSettings, type ShareSummary } from './share'
import { downloadProjectDocx, downloadProjectLatex, downloadProjectMarkdown } from './projectExport'

type Props = {
  projects: Project[]; docs: ArchiveDocument[]; idFormat: IdFormat
  initialProjectId?: string | null; initialCandidateId?: string | null
  createProject: (name: string, question: string) => Promise<Project>
  saveProject: (project: Project) => Promise<Project>
  deleteProject: (id: string) => Promise<void>
  assignDocument: (documentId: string, projectId: string) => void
  openDocument: (doc: ArchiveDocument) => void
  openResearch: (projectId: string) => void
  announce: (message: string) => void
  onDirtyChange: (dirty: boolean) => void
}

type CandidateForm = { title: string; kind: string; repository: string; reference: string }

const emptyCandidate: CandidateForm = { title: '', kind: CANDIDATE_KINDS[0], repository: '', reference: '' }
const statuses = Object.keys(CANDIDATE_STATUS) as CandidateStatus[]

export default function ProjectsPage({ projects, docs, idFormat, initialProjectId, initialCandidateId, createProject, saveProject, deleteProject, assignDocument, openDocument, openResearch, announce, onDirtyChange }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(initialProjectId || projects[0]?.id || null)
  const [draft, setDraft] = useState<Project | null>(null)
  const [baseline, setBaseline] = useState<Project | null>(null)
  const [query, setQuery] = useState('')
  const [newName, setNewName] = useState('')
  const [newQuestion, setNewQuestion] = useState('')
  const [candidate, setCandidate] = useState<CandidateForm>(emptyCandidate)
  const [customKinds, setCustomKinds] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const reservedSignature = useRef(0)
  const [shares, setShares] = useState<ShareSummary[]>([])
  const [shareBusy, setShareBusy] = useState(false)
  const [shareForm, setShareForm] = useState({ label: '', password: '', expiry: '30', settings: { showNotes: true, showCandidateNotes: true, showProvenance: true, showSources: true, allowDownloads: false } as ShareSettings })
  const changed = Boolean(draft && JSON.stringify(draft) !== JSON.stringify(baseline))

  useEffect(() => {
    if (draft && draft.id === selectedId && changed) return
    const saved = projects.find(project => project.id === selectedId)
    const next = saved ? normalizeProject(saved) : null
    setDraft(next); setBaseline(next)
  }, [selectedId, projects])
  useEffect(() => { onDirtyChange(changed || saving); return () => onDirtyChange(false) }, [changed, saving, onDirtyChange])
  useEffect(() => { if (initialProjectId) { setSelectedId(initialProjectId); setCandidate(emptyCandidate) } }, [initialProjectId])
  useEffect(() => {
    if (!initialCandidateId || !draft || draft.id !== selectedId) return
    const timer = window.setTimeout(() => document.getElementById(`candidate-${initialCandidateId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 120)
    return () => window.clearTimeout(timer)
  }, [initialCandidateId, draft?.id, selectedId])
  useEffect(() => {
    if (!selectedId) { setShares([]); return }
    let active = true
    listProjectShares(selectedId).then(list => { if (active) setShares(list) }).catch(() => {})
    return () => { active = false }
  }, [selectedId])

  const candidateKinds = useMemo(() => Array.from(new Set([...CANDIDATE_KINDS, ...customKinds, ...(draft?.candidates.map(item => item.kind).filter(Boolean) || [])])), [customKinds, draft?.candidates])
  const assignedDocs = useMemo(() => draft ? docs.filter(doc => doc.projectId === draft.id) : [], [docs, draft])
  const totalCandidates = projects.reduce((sum, project) => sum + project.candidates.length, 0)
  const totalLinked = projects.reduce((sum, project) => sum + projectStats(project).linked, 0)
  const visible = useMemo(() => projects.filter(project => [project.code, project.name, project.question].join(' ').toLocaleLowerCase('de').includes(query.trim().toLocaleLowerCase('de'))), [projects, query])

  const patch = (value: Partial<Project>) => setDraft(current => current ? { ...current, ...value } : current)
  const patchNote = (id: string, value: Partial<Project['notes'][number]>) => setDraft(current => current ? {
    ...current,
    notes: current.notes.map(note => note.id === id ? { ...note, ...value, updatedAt: new Date().toISOString() } : note),
  } : current)
  function pickCandidateKind(value: string, apply: (kind: string) => void) {
    if (value !== '__new') { apply(value); return }
    const name = window.prompt('Neue Quellenart')?.trim()
    if (!name) return
    const existing = candidateKinds.find(kind => kind.toLocaleLowerCase('de') === name.toLocaleLowerCase('de'))
    if (!existing) setCustomKinds(list => [...list, name])
    apply(existing || name)
  }
  const patchCandidate = (id: string, value: Partial<Project['candidates'][number]>) => setDraft(current => current ? {
    ...current,
    candidates: current.candidates.map(item => item.id === id ? normalizeCandidate({ ...item, ...value, updatedAt: new Date().toISOString() }) : item),
  } : current)
  const canLeave = () => !changed || window.confirm('Dieses Projekt enthält ungespeicherte Änderungen. Änderungen verwerfen?')

  function select(id: string) {
    if (saving || !canLeave()) return
    setSelectedId(id)
  }
  async function addProject() {
    if (!newName.trim() || !canLeave()) return
    setSaving(true)
    try {
      const project = await createProject(newName, newQuestion)
      setNewName(''); setNewQuestion(''); setSelectedId(project.id)
      announce(`Projekt ${project.code} angelegt.`)
    } catch (error) { announce((error as Error).message) }
    finally { setSaving(false) }
  }
  async function save() {
    if (!draft) return
    setSaving(true)
    try {
      const saved = await saveProject(draft)
      const next = normalizeProject(saved)
      setDraft(next); setBaseline(next); setCandidate(emptyCandidate)
      announce('Projekt mit Quellenkandidaten gespeichert.')
    } catch (error) { announce(`Speichern fehlgeschlagen: ${(error as Error).message}`) }
    finally { setSaving(false) }
  }
  async function addShare() {
    if (!draft) return
    if (changed) { announce('Bitte das Projekt zuerst speichern – Freigaben zeigen den gespeicherten Stand.'); return }
    setShareBusy(true)
    try {
      const created = await createProjectShare({ projectId: draft.id, label: shareForm.label, password: shareForm.password, expiresAt: expiryDate(shareForm.expiry), settings: shareForm.settings })
      setShares(list => [created, ...list])
      setShareForm(form => ({ ...form, label: '', password: '' }))
      const url = shareUrl(created.id)
      let copied = false
      try { await navigator.clipboard.writeText(url); copied = true } catch { /* manuell kopieren */ }
      announce(copied ? 'Freigabe-Link erstellt und kopiert. Er nutzt den gespeicherten Projektstand.' : `Freigabe-Link erstellt: ${url}`)
    } catch (error) { announce(`Freigabe: ${(error as Error).message}`) }
    finally { setShareBusy(false) }
  }
  async function copyShare(id: string) {
    const url = shareUrl(id)
    try { await navigator.clipboard.writeText(url); announce('Freigabe-Link kopiert.') }
    catch { announce(`Freigabe-Link: ${url}`) }
  }
  async function revoke(id: string) {
    if (!window.confirm('Diesen Freigabe-Link widerrufen? Er ist danach sofort ungültig.')) return
    setShareBusy(true)
    try { await revokeProjectShare(id); setShares(list => list.map(item => item.id === id ? { ...item, revokedAt: new Date().toISOString() } : item)); announce('Freigabe-Link widerrufen.') }
    catch (error) { announce(`Widerruf fehlgeschlagen: ${(error as Error).message}`) }
    finally { setShareBusy(false) }
  }
  async function remove() {
    if (!draft || !window.confirm(`Projekt „${draft.name}“ mit allen Quellenkandidaten löschen? Die verknüpften Archivquellen bleiben erhalten.`)) return
    setSaving(true)
    try {
      await deleteProject(draft.id)
      setSelectedId(null); setDraft(null); setBaseline(null)
      announce('Projekt gelöscht.')
    } catch (error) { announce((error as Error).message) }
    finally { setSaving(false) }
  }
  function addNote() {
    if (!draft) return
    const now = new Date().toISOString()
    patch({ notes: [...draft.notes, { id: newId(), text: '', shared: true, createdAt: now, updatedAt: now }] })
  }
  function removeNote(id: string) {
    if (!draft) return
    patch({ notes: draft.notes.filter(note => note.id !== id) })
  }
  function addCandidate() {
    if (!draft || !candidate.title.trim()) return
    const now = new Date().toISOString()
    const highest = Math.max(idFormat.nextNumber || 1, draft.number || 0, ...draft.candidates.map(item => item.number || 0))
    if (reservedSignature.current < highest) reservedSignature.current = highest
    const number = reservedSignature.current++
    patch({ candidates: [...draft.candidates, normalizeCandidate({
      id: newId(), number, code: formatCode(number, idFormat), title: candidate.title.trim(), kind: candidate.kind, repository: candidate.repository, reference: candidate.reference,
      collection: '', folio: '', creator: '', dateLabel: '', place: '', language: '', medium: '', extent: '', condition: '', rights: '', reliability: '', citation: '', accessedAt: '',
      url: '', note: '', status: 'idea', documentId: '', createdAt: now, updatedAt: now,
    })] })
    setCandidate({ ...emptyCandidate, kind: candidate.kind })
  }
  function removeCandidate(id: string) {
    if (!draft) return
    patch({ candidates: draft.candidates.filter(item => item.id !== id) })
  }
  function link(id: string, documentId: string) {
    if (!draft) return
    patch({ candidates: draft.candidates.map(item => item.id === id ? linkCandidate(item, documentId) : item) })
    if (documentId) assignDocument(documentId, draft.id)
  }

  return <div className="content projects-page">
    <div className="page-heading"><div><span className="overline accent">RECHERCHE VORBEREITEN</span><h1>Projekte</h1><p>Eine Fragestellung, viele mögliche Quellen: vormerken, sammeln und später mit dem erfassten Material verknüpfen.</p></div></div>
    <div className="research-summary">{[{ value: projects.length, label: 'Projekte' }, { value: totalCandidates, label: 'Quellenkandidaten' }, { value: totalLinked, label: 'Mit Quelle verknüpft' }].map(item => <div key={item.label}><strong>{item.value}</strong><span>{item.label}</span></div>)}</div>
    <div className="project-create">
      <input aria-label="Projektname" placeholder="Projektname, z. B. Herkunft der Familie Müller" value={newName} onChange={event => setNewName(event.target.value)} />
      <input aria-label="Fragestellung" placeholder="Fragestellung (kann später ergänzt werden)" value={newQuestion} onChange={event => setNewQuestion(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') void addProject() }} />
      <button className="primary-btn" disabled={saving || !newName.trim()} onClick={addProject}><Plus size={17} /> Projekt anlegen</button>
    </div>
    <div className="research-layout">
      <section className="research-index" aria-label="Projekte auswählen">
        <div className="research-filter"><div className="search-field"><Search size={17} /><input aria-label="Projekte durchsuchen" placeholder="Name, Kennung oder Frage" value={query} onChange={event => setQuery(event.target.value)} /></div></div>
        <div className="research-list">{visible.map(project => {
          const stats = projectStats(project)
          return <button key={project.id} className={`research-item ${selectedId === project.id ? 'active' : ''}`} aria-current={selectedId === project.id ? 'true' : undefined} disabled={saving} onClick={() => select(project.id)}>
            <span className="research-item-top"><small>{project.code}</small><ArrowRight size={15} /></span>
            <strong>{project.name}</strong>
            <span>{stats.candidates} Kandidaten · {stats.linked} verknüpft{stats.open ? ` · ${stats.open} offen` : ''}</span>
            {project.question && <span className="research-next-preview">Frage: {project.question}</span>}
          </button>
        })}{!visible.length && <div className="work-empty"><FolderKanban size={24} /><strong>{projects.length ? 'Kein passendes Projekt' : 'Noch kein Projekt'}</strong><p>{projects.length ? 'Passe den Suchbegriff an.' : 'Lege oben ein Projekt mit Fragestellung an und sammele erste Quellenideen.'}</p></div>}</div>
      </section>
      {draft ? <section className="panel research-editor">
        <div className="research-editor-head"><div><span className="overline">PROJEKT-SIGNATUR · {draft.code || 'folgt'}</span><h2>{draft.name || 'Ohne Namen'}</h2></div><button className="icon-btn danger-quiet" aria-label="Projekt löschen" disabled={saving} onClick={remove}><Trash2 size={16} /></button></div>
        <fieldset className="research-fieldset" disabled={saving}>
          <div className="section-intro"><h3>Fragestellung</h3><p>Halte die Frage fest, auf die der gesammelte Bestand später antworten soll. Quellenkandidaten dürfen hier zunächst reine Ideen sein.</p></div>
          <div className="field"><label htmlFor="project-name">Projektname</label><input id="project-name" value={draft.name} onChange={event => patch({ name: event.target.value })} /></div>
          <div className="field"><label htmlFor="project-question">Fragestellung</label><textarea id="project-question" rows={4} value={draft.question} onChange={event => patch({ question: event.target.value })} placeholder="Welche konkrete Frage soll dieses Projekt beantworten?" /><button className="text-link" type="button" onClick={() => openResearch(draft.id)}>In der Forschung öffnen <ArrowRight size={14} /></button><small>Beim Speichern wird die Frage in der zugehörigen Forschungsakte aktualisiert.</small></div>
          <div className="project-notes">
            <div className="section-intro"><h3>Notizzettel</h3><p>Mehrere Notizen pro Projekt. Nur Zettel mit „In Freigaben zeigen“ erscheinen in geteilten Links.</p></div>
            {draft.notes.map((note, index) => <article className="project-note" key={note.id}>
              <div className="project-note-head"><span className="overline">NOTIZ {index + 1}</span><div><label className="project-note-share"><input type="checkbox" checked={note.shared} onChange={event => patchNote(note.id, { shared: event.target.checked })} /> In Freigaben zeigen</label><button className="icon-btn danger-quiet" aria-label="Notiz löschen" onClick={() => removeNote(note.id)}><Trash2 size={14} /></button></div></div>
              <textarea rows={3} aria-label={`Notiz ${index + 1}`} value={note.text} onChange={event => patchNote(note.id, { text: event.target.value })} placeholder="Zeitraum, Orte, Bestände, offene Fragen …" />
            </article>)}
            {!draft.notes.length && <p className="soft-copy">Noch keine Notizzettel. Lege einen an, um Beobachtungen und offene Punkte festzuhalten.</p>}
            <button className="secondary-btn" onClick={addNote}><Plus size={15} /> Notizzettel hinzufügen</button>
          </div>

          <div className="project-candidates">
            <div className="section-intro"><h3>Mögliche Quellen</h3><p>Diese Einträge sind Vormerkungen. Sie müssen noch nicht erfasst oder hochgeladen sein und lassen sich jederzeit mit einem vorhandenen Archivdokument verknüpfen.</p></div>
            {draft.candidates.map(item => {
              const doc = docs.find(candidateDoc => candidateDoc.id === item.documentId)
              return <article className="project-candidate" id={`candidate-${item.id}`} key={item.id}>
                <div className="project-candidate-head">
                  <span className="overline">{item.code || 'Signatur folgt'} · {CANDIDATE_STATUS[item.status]}{doc ? ' · MIT QUELLE VERKNÜPFT' : ' · NOCH NICHT ERFASST'}</span>
                  <button className="icon-btn danger-quiet" aria-label="Quellenkandidat entfernen" onClick={() => removeCandidate(item.id)}><Trash2 size={15} /></button>
                </div>
                <div className="field"><label htmlFor={`candidate-title-${item.id}`}>Bezeichnung</label><input id={`candidate-title-${item.id}`} value={item.title} onChange={event => patchCandidate(item.id, { title: event.target.value })} placeholder="z. B. Taufregister Musterstadt 1881" /></div>
                <div className="field-row">
                  <div className="field"><label htmlFor={`candidate-kind-${item.id}`}>Art</label><select id={`candidate-kind-${item.id}`} value={item.kind} onChange={event => pickCandidateKind(event.target.value, kind => patchCandidate(item.id, { kind }))}>{candidateKinds.map(kind => <option key={kind} value={kind}>{kind}</option>)}<option value="__new">＋ Neue Quellenart …</option></select></div>
                  <div className="field"><label htmlFor={`candidate-status-${item.id}`}>Status</label><select id={`candidate-status-${item.id}`} value={item.status} onChange={event => patchCandidate(item.id, { status: event.target.value as CandidateStatus })}>{statuses.map(status => <option key={status} value={status}>{CANDIDATE_STATUS[status]}</option>)}</select></div>
                </div>
                <div className="field-row">
                  <div className="field"><label htmlFor={`candidate-repository-${item.id}`}>Archiv / Aufbewahrung</label><input id={`candidate-repository-${item.id}`} value={item.repository} onChange={event => patchCandidate(item.id, { repository: event.target.value })} placeholder="Pfarrarchiv, Stadtarchiv, Bibliothek" /></div>
                  <div className="field"><label htmlFor={`candidate-reference-${item.id}`}>Signatur / Bestand</label><input id={`candidate-reference-${item.id}`} value={item.reference} onChange={event => patchCandidate(item.id, { reference: event.target.value })} placeholder="Bestand, Band, Blatt" /></div>
                </div>
                <div className="field"><label htmlFor={`candidate-url-${item.id}`}>Online-Fundstelle</label><input id={`candidate-url-${item.id}`} value={item.url} onChange={event => patchCandidate(item.id, { url: event.target.value })} placeholder="https://…" /></div>
                <div className="field"><label htmlFor={`candidate-note-${item.id}`}>Notiz</label><textarea id={`candidate-note-${item.id}`} rows={2} value={item.note} onChange={event => patchCandidate(item.id, { note: event.target.value })} placeholder="Warum könnte diese Quelle die Frage beantworten?" /></div>
                <details className="candidate-details"><summary>Weitere Quellenangaben <span>optional</span></summary>
                  <div className="field-row"><div className="field"><label htmlFor={`candidate-creator-${item.id}`}>Urheber / Aussteller</label><input id={`candidate-creator-${item.id}`} value={item.creator} onChange={event => patchCandidate(item.id, { creator: event.target.value })} placeholder="Person oder Institution" /></div><div className="field"><label htmlFor={`candidate-collection-${item.id}`}>Bestand / Serie</label><input id={`candidate-collection-${item.id}`} value={item.collection} onChange={event => patchCandidate(item.id, { collection: event.target.value })} placeholder="z. B. Taufregister" /></div></div>
                  <div className="field-row"><div className="field"><label htmlFor={`candidate-folio-${item.id}`}>Blatt / Seite / Eintrag</label><input id={`candidate-folio-${item.id}`} value={item.folio} onChange={event => patchCandidate(item.id, { folio: event.target.value })} placeholder="Bl. 12r, Eintrag 47" /></div><div className="field"><label htmlFor={`candidate-date-${item.id}`}>Zeitraum / Datierung</label><input id={`candidate-date-${item.id}`} value={item.dateLabel} onChange={event => patchCandidate(item.id, { dateLabel: event.target.value })} placeholder="1881 oder 1880–1885" /></div></div>
                  <div className="field-row"><div className="field"><label htmlFor={`candidate-place-${item.id}`}>Ort</label><input id={`candidate-place-${item.id}`} value={item.place} onChange={event => patchCandidate(item.id, { place: event.target.value })} placeholder="Musterstadt" /></div><div className="field"><label htmlFor={`candidate-language-${item.id}`}>Sprache</label><input id={`candidate-language-${item.id}`} value={item.language} onChange={event => patchCandidate(item.id, { language: event.target.value })} placeholder="Deutsch, Latein" /></div></div>
                  <div className="field-row"><div className="field"><label htmlFor={`candidate-medium-${item.id}`}>Überlieferung</label><select id={`candidate-medium-${item.id}`} value={item.medium} onChange={event => patchCandidate(item.id, { medium: event.target.value })}><option value="">Ungeklärt</option><option>Original</option><option>Abschrift</option><option>Kopie</option><option>Digitalisat</option><option>Edition</option></select></div><div className="field"><label htmlFor={`candidate-extent-${item.id}`}>Umfang</label><input id={`candidate-extent-${item.id}`} value={item.extent} onChange={event => patchCandidate(item.id, { extent: event.target.value })} placeholder="1 Band, 240 Seiten" /></div></div>
                  <div className="field-row"><div className="field"><label htmlFor={`candidate-condition-${item.id}`}>Erhaltung</label><input id={`candidate-condition-${item.id}`} value={item.condition} onChange={event => patchCandidate(item.id, { condition: event.target.value })} placeholder="vollständig, beschädigt" /></div><div className="field"><label htmlFor={`candidate-rights-${item.id}`}>Rechte / Nutzung</label><input id={`candidate-rights-${item.id}`} value={item.rights} onChange={event => patchCandidate(item.id, { rights: event.target.value })} placeholder="einsehbar, Reproduktion erlaubt" /></div></div>
                  <div className="field"><label htmlFor={`candidate-reliability-${item.id}`}>Aussagekraft / Zuverlässigkeit</label><textarea id={`candidate-reliability-${item.id}`} rows={2} value={item.reliability} onChange={event => patchCandidate(item.id, { reliability: event.target.value })} placeholder="Nähe zum Ereignis, Interesse des Verfassers, bekannte Lücken" /></div>
                  <div className="field"><label htmlFor={`candidate-citation-${item.id}`}>Eigenes Quellenzitat</label><textarea id={`candidate-citation-${item.id}`} rows={2} value={item.citation} onChange={event => patchCandidate(item.id, { citation: event.target.value })} placeholder="Vollständige Zitierweise für die Seminararbeit" /></div>
                  <div className="field"><label htmlFor={`candidate-accessed-${item.id}`}>Abrufdatum <span>bei Online-Quellen</span></label><input id={`candidate-accessed-${item.id}`} type="date" value={item.accessedAt} onChange={event => patchCandidate(item.id, { accessedAt: event.target.value })} /></div>
                </details>
                {doc ? <div className="project-linked"><Link2 size={15} /><span>{doc.code} · {doc.title}</span><button className="text-link" onClick={() => openDocument(doc)}>Quelle öffnen</button><button className="text-link" onClick={() => link(item.id, '')}><Unlink size={13} /> Verknüpfung lösen</button></div>
                  : <div className="research-add-link"><select aria-label={`Quelle mit ${item.title} verknüpfen`} value="" onChange={event => link(item.id, event.target.value)}><option value="">{docs.length ? 'Mit vorhandener Quelle verknüpfen …' : 'Noch keine Quelle im Archiv erfasst'}</option>{docs.map(candidateDoc => <option key={candidateDoc.id} value={candidateDoc.id}>{candidateDoc.code} · {candidateDoc.title}</option>)}</select></div>}
              </article>
            })}
            {!draft.candidates.length && <div className="work-empty"><FolderKanban size={24} /><strong>Noch keine Quellen vorgemerkt</strong><p>Notiere zuerst, welche Quellen du prüfen willst – auch wenn noch keine Datei vorliegt.</p></div>}

            <div className="project-assigned"><div className="section-intro"><h3>Zugeordnete Archivquellen</h3><p>Erfasste Quellen mit Dateien, die diesem Projekt zugeordnet sind. Sie erscheinen ebenfalls im Quellenkatalog.</p></div>
              {assignedDocs.map(doc => <div className="project-linked" key={doc.id}><Link2 size={15} /><span>{doc.code} · {doc.title}</span><button className="text-link" onClick={() => openDocument(doc)}>Quelle öffnen</button><button className="text-link" onClick={() => assignDocument(doc.id, '')}><Unlink size={13} /> Zuordnung lösen</button></div>)}
              {!assignedDocs.length && <p className="soft-copy">Noch keine erfasste Quelle mit Dateien zugeordnet. Verknüpfe einen Kandidaten mit einer vorhandenen Quelle oder ordne sie in der Detailansicht zu.</p>}
            </div>

            <div className="project-candidate-add">
              <h3>Quellenkandidat vormerken</h3>
              <div className="field"><label htmlFor="candidate-new-title">Bezeichnung</label><input id="candidate-new-title" value={candidate.title} onChange={event => setCandidate({ ...candidate, title: event.target.value })} placeholder="z. B. Heiratsregister 1902" /></div>
              <div className="field-row">
                <div className="field"><label htmlFor="candidate-new-kind">Art</label><select id="candidate-new-kind" value={candidate.kind} onChange={event => pickCandidateKind(event.target.value, kind => setCandidate({ ...candidate, kind }))}>{candidateKinds.map(kind => <option key={kind} value={kind}>{kind}</option>)}<option value="__new">＋ Neue Quellenart …</option></select></div>
                <div className="field"><label htmlFor="candidate-new-repository">Archiv / Aufbewahrung</label><input id="candidate-new-repository" value={candidate.repository} onChange={event => setCandidate({ ...candidate, repository: event.target.value })} /></div>
              </div>
              <div className="field-row">
                <div className="field"><label htmlFor="candidate-new-reference">Signatur / Bestand</label><input id="candidate-new-reference" value={candidate.reference} onChange={event => setCandidate({ ...candidate, reference: event.target.value })} /></div>
                <div className="field"><label htmlFor="candidate-new-submit">&nbsp;</label><button id="candidate-new-submit" className="secondary-btn" disabled={!candidate.title.trim()} onClick={addCandidate}><Plus size={15} /> Kandidat hinzufügen</button></div>
              </div>
            </div>
          </div>
        </fieldset>
        <div className="research-save"><button className="primary-btn" disabled={saving || !changed || !draft.name.trim()} onClick={save}><Check size={16} /> {saving ? 'Speichere …' : 'Projekt speichern'}</button><span role="status">{saving ? 'Speichervorgang läuft.' : changed ? 'Ungespeicherte Änderungen' : 'Im Archiv gespeichert'}</span></div>
        <div className="project-export"><span className="overline">EXPORT FÜR DIE SEMINARARBEIT</span><div><button className="secondary-btn" onClick={() => downloadProjectMarkdown(draft, docs)}>Markdown</button><button className="secondary-btn" onClick={() => downloadProjectLatex(draft, docs)}>LaTeX</button><button className="secondary-btn" onClick={() => void downloadProjectDocx(draft, docs)}><Download size={15} /> Word</button></div></div>
        <section className="share-panel" aria-label="Freigabe-Links">
          <div className="share-panel-head"><div><span className="overline">TEILEN</span><h3>Freigabe-Links</h3></div><Share2 size={18} /></div>
          <p className="share-hint">Links zeigen den <strong>gespeicherten</strong> Stand des Projekts ohne den Zugangscode des Archivs. Einstellungen und Passwort gelten pro Link.</p>
          <div className="share-form">
            <div className="field-row"><div className="field"><label htmlFor="share-label">Bezeichnung</label><input id="share-label" value={shareForm.label} onChange={event => setShareForm({ ...shareForm, label: event.target.value })} placeholder="z. B. Seminararbeit" /></div><div className="field"><label htmlFor="share-expiry">Gültig</label><select id="share-expiry" value={shareForm.expiry} onChange={event => setShareForm({ ...shareForm, expiry: event.target.value })}><option value="7">7 Tage</option><option value="30">30 Tage</option><option value="90">90 Tage</option><option value="never">Unbegrenzt</option></select></div></div>
            <div className="field"><label htmlFor="share-password">Passwort (optional)</label><input id="share-password" type="password" autoComplete="new-password" value={shareForm.password} onChange={event => setShareForm({ ...shareForm, password: event.target.value })} placeholder="Ohne Passwort reicht der Link" /></div>
            <div className="share-toggles">{SHARE_SETTING_LABELS.map(item => <label key={item.key} className="share-toggle"><input type="checkbox" checked={shareForm.settings[item.key]} onChange={event => setShareForm({ ...shareForm, settings: { ...shareForm.settings, [item.key]: event.target.checked } })} /><span><strong>{item.label}</strong><small>{item.hint}</small></span></label>)}</div>
            <button className="secondary-btn" disabled={shareBusy} onClick={addShare}><Link2 size={15} /> Link erstellen</button>
          </div>
          <div className="share-list">
            {shares.map(share => <article key={share.id} className={share.revokedAt ? 'revoked' : ''}>
              <div className="share-list-head"><strong>{share.label}</strong><span>{share.revokedAt ? 'Widerrufen' : share.expiresAt && Date.parse(share.expiresAt) <= Date.now() ? 'abgelaufen' : share.expiresAt ? `bis ${new Date(share.expiresAt).toLocaleDateString('de-DE')}` : 'unbegrenzt'}{share.passwordProtected ? ' · Passwort' : ' · ohne Passwort'}</span></div>
              <div className="share-link-row"><input readOnly aria-label={`Link ${share.label}`} value={shareUrl(share.id)} onFocus={event => event.currentTarget.select()} /><button className="icon-btn" aria-label="Link kopieren" onClick={() => void copyShare(share.id)}><Copy size={15} /></button>{!share.revokedAt && <a className="icon-btn" href={shareUrl(share.id)} target="_blank" rel="noreferrer noopener" aria-label="Freigabe im neuen Tab öffnen" title="Freigabe im neuen Tab öffnen"><ArrowUpRight size={15} /></a>}{!share.revokedAt && <button className="text-link" disabled={shareBusy} onClick={() => void revoke(share.id)}>Widerrufen</button>}</div>
              <div className="share-badges">{SHARE_SETTING_LABELS.filter(item => share.settings[item.key]).map(item => <span key={item.key}>{item.label}</span>)}{!SHARE_SETTING_LABELS.some(item => share.settings[item.key]) && <span>Nur Projekt und Kandidaten</span>}</div>
            </article>)}
            {!shares.length && <p className="soft-copy">Noch kein Freigabe-Link für dieses Projekt.</p>}
          </div>
        </section>
      </section> : <section className="panel research-empty"><FolderKanban size={30} /><h2>Ein Projekt auswählen</h2><p>Jedes Projekt bündelt eine Fragestellung und die Quellen, die du dafür prüfen willst. Vormerkungen brauchen noch keine Dateien.</p><ol className="method-sequence"><li>Fragestellung festhalten</li><li>Mögliche Quellen als Kandidaten sammeln</li><li>Vorhandenes Material mit Kandidaten verknüpfen</li><li>Erfasste Quellen in der Forschungsakte auswerten</li></ol></section>}
    </div>
  </div>
}
