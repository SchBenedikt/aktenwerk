import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Check, FolderKanban, Link2, Plus, Search, Trash2, Unlink } from 'lucide-react'
import type { ArchiveDocument } from './storage'
import type { CandidateStatus, Project } from './projects'
import { CANDIDATE_KINDS, CANDIDATE_STATUS, linkCandidate, normalizeCandidate, normalizeProject, projectStats } from './projects'
import { newId } from './identity'

type Props = {
  projects: Project[]; docs: ArchiveDocument[]
  createProject: (name: string, question: string) => Promise<Project>
  saveProject: (project: Project) => Promise<void>
  deleteProject: (id: string) => Promise<void>
  openDocument: (doc: ArchiveDocument) => void
  announce: (message: string) => void
  onDirtyChange: (dirty: boolean) => void
}

type CandidateForm = { title: string; kind: string; repository: string; reference: string }

const emptyCandidate: CandidateForm = { title: '', kind: CANDIDATE_KINDS[0], repository: '', reference: '' }
const statuses = Object.keys(CANDIDATE_STATUS) as CandidateStatus[]

export default function ProjectsPage({ projects, docs, createProject, saveProject, deleteProject, openDocument, announce, onDirtyChange }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(projects[0]?.id || null)
  const [draft, setDraft] = useState<Project | null>(null)
  const [baseline, setBaseline] = useState<Project | null>(null)
  const [query, setQuery] = useState('')
  const [newName, setNewName] = useState('')
  const [newQuestion, setNewQuestion] = useState('')
  const [candidate, setCandidate] = useState<CandidateForm>(emptyCandidate)
  const [saving, setSaving] = useState(false)
  const changed = Boolean(draft && JSON.stringify(draft) !== JSON.stringify(baseline))

  useEffect(() => {
    if (draft && draft.id === selectedId && changed) return
    const saved = projects.find(project => project.id === selectedId)
    const next = saved ? normalizeProject(saved) : null
    setDraft(next); setBaseline(next)
  }, [selectedId, projects])
  useEffect(() => { onDirtyChange(changed || saving); return () => onDirtyChange(false) }, [changed, saving, onDirtyChange])

  const totalCandidates = projects.reduce((sum, project) => sum + project.candidates.length, 0)
  const totalLinked = projects.reduce((sum, project) => sum + projectStats(project).linked, 0)
  const visible = useMemo(() => projects.filter(project => [project.code, project.name, project.question].join(' ').toLocaleLowerCase('de').includes(query.trim().toLocaleLowerCase('de'))), [projects, query])

  const patch = (value: Partial<Project>) => setDraft(current => current ? { ...current, ...value } : current)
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
      await saveProject(draft)
      const next = normalizeProject(draft)
      setDraft(next); setBaseline(next); setCandidate(emptyCandidate)
      announce('Projekt mit Quellenkandidaten gespeichert.')
    } catch (error) { announce(`Speichern fehlgeschlagen: ${(error as Error).message}`) }
    finally { setSaving(false) }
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
  function addCandidate() {
    if (!draft || !candidate.title.trim()) return
    const now = new Date().toISOString()
    patch({ candidates: [...draft.candidates, normalizeCandidate({
      id: newId(), title: candidate.title.trim(), kind: candidate.kind, repository: candidate.repository, reference: candidate.reference,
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
        <div className="research-editor-head"><div><span className="overline">PROJEKT · {draft.code}</span><h2>{draft.name || 'Ohne Namen'}</h2></div><button className="icon-btn danger-quiet" aria-label="Projekt löschen" disabled={saving} onClick={remove}><Trash2 size={16} /></button></div>
        <fieldset className="research-fieldset" disabled={saving}>
          <div className="section-intro"><h3>Fragestellung</h3><p>Halte die Frage fest, auf die der gesammelte Bestand später antworten soll. Quellenkandidaten dürfen hier zunächst reine Ideen sein.</p></div>
          <div className="field"><label htmlFor="project-name">Projektname</label><input id="project-name" value={draft.name} onChange={event => patch({ name: event.target.value })} /></div>
          <div className="field"><label htmlFor="project-question">Fragestellung</label><textarea id="project-question" rows={4} value={draft.question} onChange={event => patch({ question: event.target.value })} placeholder="Welche konkrete Frage soll dieses Projekt beantworten?" /></div>
          <div className="field"><label htmlFor="project-note">Notizen zum Vorgehen</label><textarea id="project-note" rows={3} value={draft.note} onChange={event => patch({ note: event.target.value })} placeholder="Zeitraum, Orte, Bestände, die du durchsuchen willst" /></div>

          <div className="project-candidates">
            <div className="section-intro"><h3>Mögliche Quellen</h3><p>Diese Einträge sind Vormerkungen. Sie müssen noch nicht erfasst oder hochgeladen sein und lassen sich jederzeit mit einem vorhandenen Archivdokument verknüpfen.</p></div>
            {draft.candidates.map(item => {
              const doc = docs.find(candidateDoc => candidateDoc.id === item.documentId)
              return <article className="project-candidate" key={item.id}>
                <div className="project-candidate-head">
                  <span className="overline">{CANDIDATE_STATUS[item.status]}{doc ? ' · MIT QUELLE VERKNÜPFT' : ' · NOCH NICHT ERFASST'}</span>
                  <button className="icon-btn danger-quiet" aria-label="Quellenkandidat entfernen" onClick={() => removeCandidate(item.id)}><Trash2 size={15} /></button>
                </div>
                <div className="field"><label htmlFor={`candidate-title-${item.id}`}>Bezeichnung</label><input id={`candidate-title-${item.id}`} value={item.title} onChange={event => patchCandidate(item.id, { title: event.target.value })} placeholder="z. B. Taufregister Musterstadt 1881" /></div>
                <div className="field-row">
                  <div className="field"><label htmlFor={`candidate-kind-${item.id}`}>Art</label><select id={`candidate-kind-${item.id}`} value={item.kind} onChange={event => patchCandidate(item.id, { kind: event.target.value })}>{CANDIDATE_KINDS.map(kind => <option key={kind} value={kind}>{kind}</option>)}</select></div>
                  <div className="field"><label htmlFor={`candidate-status-${item.id}`}>Status</label><select id={`candidate-status-${item.id}`} value={item.status} onChange={event => patchCandidate(item.id, { status: event.target.value as CandidateStatus })}>{statuses.map(status => <option key={status} value={status}>{CANDIDATE_STATUS[status]}</option>)}</select></div>
                </div>
                <div className="field-row">
                  <div className="field"><label htmlFor={`candidate-repository-${item.id}`}>Archiv / Aufbewahrung</label><input id={`candidate-repository-${item.id}`} value={item.repository} onChange={event => patchCandidate(item.id, { repository: event.target.value })} placeholder="Pfarrarchiv, Stadtarchiv, Bibliothek" /></div>
                  <div className="field"><label htmlFor={`candidate-reference-${item.id}`}>Signatur / Bestand</label><input id={`candidate-reference-${item.id}`} value={item.reference} onChange={event => patchCandidate(item.id, { reference: event.target.value })} placeholder="Bestand, Band, Blatt" /></div>
                </div>
                <div className="field"><label htmlFor={`candidate-url-${item.id}`}>Online-Fundstelle</label><input id={`candidate-url-${item.id}`} value={item.url} onChange={event => patchCandidate(item.id, { url: event.target.value })} placeholder="https://…" /></div>
                <div className="field"><label htmlFor={`candidate-note-${item.id}`}>Notiz</label><textarea id={`candidate-note-${item.id}`} rows={2} value={item.note} onChange={event => patchCandidate(item.id, { note: event.target.value })} placeholder="Warum könnte diese Quelle die Frage beantworten?" /></div>
                {doc ? <div className="project-linked"><Link2 size={15} /><span>{doc.code} · {doc.title}</span><button className="text-link" onClick={() => openDocument(doc)}>Quelle öffnen</button><button className="text-link" onClick={() => link(item.id, '')}><Unlink size={13} /> Verknüpfung lösen</button></div>
                  : <div className="research-add-link"><select aria-label={`Quelle mit ${item.title} verknüpfen`} value="" onChange={event => link(item.id, event.target.value)}><option value="">{docs.length ? 'Mit vorhandener Quelle verknüpfen …' : 'Noch keine Quelle im Archiv erfasst'}</option>{docs.map(candidateDoc => <option key={candidateDoc.id} value={candidateDoc.id}>{candidateDoc.code} · {candidateDoc.title}</option>)}</select></div>}
              </article>
            })}
            {!draft.candidates.length && <div className="work-empty"><FolderKanban size={24} /><strong>Noch keine Quellen vorgemerkt</strong><p>Notiere zuerst, welche Quellen du prüfen willst – auch wenn noch keine Datei vorliegt.</p></div>}

            <div className="project-candidate-add">
              <h3>Quellenkandidat vormerken</h3>
              <div className="field"><label htmlFor="candidate-new-title">Bezeichnung</label><input id="candidate-new-title" value={candidate.title} onChange={event => setCandidate({ ...candidate, title: event.target.value })} placeholder="z. B. Heiratsregister 1902" /></div>
              <div className="field-row">
                <div className="field"><label htmlFor="candidate-new-kind">Art</label><select id="candidate-new-kind" value={candidate.kind} onChange={event => setCandidate({ ...candidate, kind: event.target.value })}>{CANDIDATE_KINDS.map(kind => <option key={kind} value={kind}>{kind}</option>)}</select></div>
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
      </section> : <section className="panel research-empty"><FolderKanban size={30} /><h2>Ein Projekt auswählen</h2><p>Jedes Projekt bündelt eine Fragestellung und die Quellen, die du dafür prüfen willst. Vormerkungen brauchen noch keine Dateien.</p><ol className="method-sequence"><li>Fragestellung festhalten</li><li>Mögliche Quellen als Kandidaten sammeln</li><li>Vorhandenes Material mit Kandidaten verknüpfen</li><li>Erfasste Quellen in der Forschungsakte auswerten</li></ol></section>}
    </div>
  </div>
}
