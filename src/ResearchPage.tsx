import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, BookOpenText, Check, CircleHelp, Plus, Search, Trash2 } from 'lucide-react'
import type { ArchiveDocument } from './storage'
import type { Person } from './people'
import type { ResearchTask, ResearchStatus, ResearchPriority } from './research'
import { researchSort } from './research'

type Props = {
  tasks: ResearchTask[]
  people: Person[]
  docs: ArchiveDocument[]
  createTask: (title: string) => Promise<ResearchTask>
  saveTask: (task: ResearchTask) => Promise<void>
  deleteTask: (id: string) => Promise<void>
  openDocument: (doc: ArchiveDocument) => void
  announce: (message: string) => void
}

const statusLabels: Record<ResearchStatus, string> = { open: 'Offen', working: 'In Arbeit', answered: 'Beantwortet' }

export default function ResearchPage({ tasks, people, docs, createTask, saveTask, deleteTask, openDocument, announce }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState<ResearchTask | null>(null)
  const [newTitle, setNewTitle] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | ResearchStatus>('all')
  const [saving, setSaving] = useState(false)
  const [personToAdd, setPersonToAdd] = useState('')
  const [documentToAdd, setDocumentToAdd] = useState('')
  useEffect(() => { setDraft(tasks.find(task => task.id === selectedId) || null) }, [selectedId, tasks])
  const visible = useMemo(() => tasks.filter(task => (filter === 'all' || task.status === filter) && [task.title, task.question, task.nextStep, task.finding, ...task.personIds.map(id => people.find(person => person.id === id)?.name || ''), ...task.documentIds.map(id => docs.find(doc => doc.id === id)?.code || '')].join(' ').toLocaleLowerCase('de').includes(query.trim().toLocaleLowerCase('de'))).sort(researchSort), [tasks, filter, query, people, docs])
  const changed = Boolean(draft && JSON.stringify(draft) !== JSON.stringify(tasks.find(task => task.id === draft.id)))
  const patch = (value: Partial<ResearchTask>) => setDraft(current => current ? { ...current, ...value } : current)
  async function add() {
    if (!newTitle.trim()) return
    setSaving(true)
    try { const task = await createTask(newTitle); setNewTitle(''); setSelectedId(task.id); announce('Forschungsfrage angelegt.') }
    catch (error) { announce((error as Error).message) }
    finally { setSaving(false) }
  }
  async function save() {
    if (!draft) return
    setSaving(true)
    try { await saveTask(draft); announce('Forschungsfrage im WebDAV-Archiv gesichert.') }
    catch (error) { announce(`Speichern fehlgeschlagen: ${(error as Error).message}`) }
    finally { setSaving(false) }
  }
  async function remove() {
    if (!draft || !window.confirm(`Forschungsfrage „${draft.title}“ löschen?`)) return
    setSaving(true)
    try { await deleteTask(draft.id); setSelectedId(null); announce('Forschungsfrage gelöscht.') }
    catch (error) { announce((error as Error).message) }
    finally { setSaving(false) }
  }
  const open = tasks.filter(task => task.status !== 'answered').length
  const undated = docs.filter(doc => doc.dateStatus === 'unknown').length
  const untranscribed = docs.reduce((count, doc) => count + doc.assets.filter(asset => !asset.transcript.trim()).length, 0)
  return <div className="content research-page">
    <div className="page-heading"><div><span className="overline accent">FORSCHUNG</span><h1>Fragen & Befunde</h1><p>Halte offene Fragen, nächste Schritte und Belege fest. Eine Vermutung wird erst durch deine Prüfung zum Befund.</p></div></div>
    <div className="research-summary"><div><strong>{open}</strong><span>offene Fragen</span></div><div><strong>{undated}</strong><span>Dokumente ohne Datum</span></div><div><strong>{untranscribed}</strong><span>Seiten ohne Abschrift</span></div></div>
    <div className="research-create"><input aria-label="Neue Forschungsfrage" placeholder="z. B. Sind die beiden Anna Müller dieselbe Person?" value={newTitle} onChange={event => setNewTitle(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') add() }} /><button className="primary-btn" disabled={saving || !newTitle.trim()} onClick={add}><Plus size={17} /> Frage anlegen</button></div>
    <div className="research-layout"><section className="research-index"><div className="research-filter"><div className="search-field"><Search size={17} /><input aria-label="Forschungsfragen suchen" placeholder="Fragen durchsuchen" value={query} onChange={event => setQuery(event.target.value)} /></div><select aria-label="Fragen nach Status filtern" value={filter} onChange={event => setFilter(event.target.value as typeof filter)}><option value="all">Alle Status</option>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div><div className="research-list">{visible.map(task => <button key={task.id} className={`research-item ${selectedId === task.id ? 'active' : ''}`} onClick={() => { if (changed && !window.confirm('Ungespeicherte Änderungen verwerfen?')) return; setSelectedId(task.id) }}><span className="research-item-top"><small>{statusLabels[task.status]}{task.priority === 'high' ? ' · Wichtig' : ''}</small><ArrowRight size={15} /></span><strong>{task.title}</strong><span>{task.personIds.length} Personen · {task.documentIds.length} Dokumente</span></button>)}{!visible.length && <div className="empty-list"><CircleHelp size={26} /><h2>Keine Fragen gefunden</h2><p>Du kannst auch mit einer Vermutung oder einer unbekannten Identität beginnen.</p></div>}</div></section>
      {draft ? <section className="panel research-editor"><div className="research-editor-head"><div><span className="overline">FORSCHUNGSFRAGE</span><h2>{draft.title || 'Ohne Titel'}</h2></div><button className="secondary-btn danger-quiet" disabled={saving} onClick={remove}><Trash2 size={15} /> Löschen</button></div><div className="field"><label htmlFor="research-title">Titel</label><input id="research-title" value={draft.title} onChange={event => patch({ title: event.target.value })} /></div><div className="field"><label htmlFor="research-question">Was soll geklärt werden?</label><textarea id="research-question" rows={3} value={draft.question} onChange={event => patch({ question: event.target.value })} placeholder="Formuliere die Unsicherheit möglichst konkret." /></div><div className="field-row"><div className="field"><label htmlFor="research-status">Stand</label><select id="research-status" value={draft.status} onChange={event => patch({ status: event.target.value as ResearchStatus })}>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div><div className="field"><label htmlFor="research-priority">Priorität</label><select id="research-priority" value={draft.priority} onChange={event => patch({ priority: event.target.value as ResearchPriority })}><option value="normal">Normal</option><option value="high">Wichtig</option></select></div></div><div className="field"><label htmlFor="research-next">Nächster konkreter Schritt</label><textarea id="research-next" rows={3} value={draft.nextStep} onChange={event => patch({ nextStep: event.target.value })} placeholder="z. B. zweite Seite entziffern oder Kirchenbuch prüfen" /></div><div className="field"><label htmlFor="research-finding">Befund / bisherige Erkenntnis</label><textarea id="research-finding" rows={5} value={draft.finding} onChange={event => patch({ finding: event.target.value })} placeholder="Was ist belegt? Was bleibt eine Vermutung?" /></div><div className="research-links"><div><h3>Betroffene Personen</h3><div className="research-add-link"><select aria-label="Person verknüpfen" value={personToAdd} onChange={event => setPersonToAdd(event.target.value)}><option value="">Person auswählen</option>{people.filter(person => !draft.personIds.includes(person.id)).map(person => <option key={person.id} value={person.id}>{person.code} · {person.name}</option>)}</select><button className="secondary-btn" disabled={!personToAdd} onClick={() => { patch({ personIds: [...draft.personIds, personToAdd] }); setPersonToAdd('') }}><Plus size={15} /> Hinzufügen</button></div><div className="research-chips">{draft.personIds.map(id => { const person = people.find(item => item.id === id); return <span key={id}>{person ? `${person.code} · ${person.name}` : id}<button aria-label="Personenverknüpfung entfernen" onClick={() => patch({ personIds: draft.personIds.filter(item => item !== id) })}>×</button></span> })}{!draft.personIds.length && <small>Noch keine Person zugeordnet.</small>}</div>{draft.personIds.length > 1 && <div className="identity-compare"><strong>Identitäten vergleichen</strong><p>Gleiche Namen sind kein Beleg für dieselbe Person. Vergleiche die bekannten Daten und halte deine Schlussfolgerung oben als Befund fest.</p><div>{draft.personIds.map(id => { const person = people.find(item => item.id === id); return person && <article key={id}><small>{person.code}</small><b>{person.name}</b><span>Geburt: {person.birth.precision === 'unknown' ? 'unbekannt' : person.birth.value || 'unbekannt'}</span><span>Tod: {person.death.precision === 'unknown' ? 'unbekannt' : person.death.value || 'unbekannt'}</span><span>Ort: {person.birthPlace || person.residence || 'unbekannt'}</span><span>Belegte Dokumente: {docs.filter(doc => (doc.personIds || []).includes(id)).length}</span></article> })}</div></div>}</div><div><h3>Quellen & Dokumente</h3><div className="research-add-link"><select aria-label="Dokument verknüpfen" value={documentToAdd} onChange={event => setDocumentToAdd(event.target.value)}><option value="">Dokument auswählen</option>{docs.filter(doc => !draft.documentIds.includes(doc.id)).map(doc => <option key={doc.id} value={doc.id}>{doc.code} · {doc.title}</option>)}</select><button className="secondary-btn" disabled={!documentToAdd} onClick={() => { patch({ documentIds: [...draft.documentIds, documentToAdd] }); setDocumentToAdd('') }}><Plus size={15} /> Hinzufügen</button></div><div className="research-chips">{draft.documentIds.map(id => { const doc = docs.find(item => item.id === id); return <span key={id}>{doc ? <button className="research-doc-link" onClick={() => openDocument(doc)}>{doc.code} · {doc.title}</button> : id}<button aria-label="Dokumentverknüpfung entfernen" onClick={() => patch({ documentIds: draft.documentIds.filter(item => item !== id) })}>×</button></span> })}{!draft.documentIds.length && <small>Noch kein Beleg zugeordnet.</small>}</div></div></div><div className="research-save"><button className="primary-btn" disabled={saving || !changed || !draft.title.trim()} onClick={save}><Check size={16} /> {saving ? 'Speichere …' : 'Änderungen speichern'}</button><small>{changed ? 'Änderungen sind noch nicht gesichert.' : 'Im WebDAV-Archiv gesichert.'}</small></div></section> : <section className="panel research-empty"><BookOpenText size={28} /><h2>Eine Frage auswählen</h2><p>Forschungsfragen verbinden Personen, Dokumente und deinen aktuellen Kenntnisstand.</p><p>Bei gleichnamigen Personen kannst du beide IDs zuordnen und ihre Identität offen prüfen.</p></section>}
    </div>
  </div>
}
