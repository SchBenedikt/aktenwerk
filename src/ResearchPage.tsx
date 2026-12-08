import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, BookOpenText, Check, CheckCircle2, Circle, Download, Plus, Search, Trash2 } from 'lucide-react'
import type { ArchiveDocument } from './storage'
import type { Person } from './people'
import type { ResearchTask, ResearchStatus, SourceAssessment } from './research'
import type { Project } from './projects'
import { normalizeResearchTask, researchSort } from './research'
import { researchReadiness, sourceCitation } from './sources'
import { exportResearchReport } from './backup'
import { newId } from './identity'

type Props = {
  tasks: ResearchTask[]; people: Person[]; docs: ArchiveDocument[]; projects: Project[]; initialTaskId?: string | null
  openProject?: (projectId: string) => void
  createTask: (title: string) => Promise<ResearchTask>; saveTask: (task: ResearchTask) => Promise<void>
  deleteTask: (id: string) => Promise<void>; openDocument: (doc: ArchiveDocument) => void
  announce: (message: string) => void; onDirtyChange: (dirty: boolean) => void
}
const statuses: Record<ResearchStatus, string> = { open: 'Offen', working: 'In Bearbeitung', answered: 'Abgeschlossen' }
const tabs = [['question', 'Fragestellung'], ['evidence', 'Quellen & Belege'], ['conclusion', 'Auswertung'], ['journal', 'Protokoll']] as const

type Tab = typeof tabs[number][0]
export default function ResearchPage({ tasks, people, docs, projects, initialTaskId, createTask, saveTask, deleteTask, openDocument, openProject, announce, onDirtyChange }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(initialTaskId || null)
  const [draft, setDraft] = useState<ResearchTask | null>(null)
  const [baseline, setBaseline] = useState<ResearchTask | null>(null)
  const [tab, setTab] = useState<Tab>('question')
  const [newTitle, setNewTitle] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | ResearchStatus>('all')
  const [saving, setSaving] = useState(false)
  const [personToAdd, setPersonToAdd] = useState('')
  const [documentToAdd, setDocumentToAdd] = useState('')
  const [journalAction, setJournalAction] = useState('')
  const [journalResult, setJournalResult] = useState('')
  const [journalDate, setJournalDate] = useState(() => new Date().toISOString().slice(0, 10))
  const changed = Boolean(draft && JSON.stringify(draft) !== JSON.stringify(baseline))
  useEffect(() => {
    if (!draft || draft.id !== selectedId || !changed) {
      const saved = tasks.find(task => task.id === selectedId)
      const next = saved ? normalizeResearchTask(saved) : null
      setDraft(next); setBaseline(next)
    }
  }, [selectedId, tasks])
  useEffect(() => { onDirtyChange(changed || saving || Boolean(journalAction.trim() || journalResult.trim())); return () => onDirtyChange(false) }, [changed, saving, journalAction, journalResult, onDirtyChange])
  const visible = useMemo(() => tasks.filter(task => (filter === 'all' || task.status === filter) && [task.title, task.question, task.finding, task.nextStep, projects.find(project => project.id === task.projectId)?.name || ''].join(' ').toLocaleLowerCase('de').includes(query.trim().toLocaleLowerCase('de'))).sort(researchSort), [tasks, query, filter, projects])
  const linkedProject = draft ? projects.find(project => project.id === draft.projectId) : undefined
  const patch = (value: Partial<ResearchTask>) => setDraft(current => current ? { ...current, ...value } : current)
  const journalChanged = Boolean(journalAction.trim() || journalResult.trim())
  const canLeave = () => !(changed || journalChanged) || window.confirm('Diese Forschungsakte enthält ungespeicherte Änderungen. Änderungen verwerfen?')
  function select(id: string) { if (saving || !canLeave()) return; setSelectedId(id); setTab('question'); setJournalAction(''); setJournalResult('') }
  async function add() {
    if (!newTitle.trim() || !canLeave()) return
    setSaving(true)
    try { const task = await createTask(newTitle); setNewTitle(''); setSelectedId(task.id); setTab('question') }
    catch (error) { announce((error as Error).message) }
    finally { setSaving(false) }
  }
  async function save() {
    if (!draft) return
    setSaving(true)
    const next = { ...draft, updatedAt: new Date().toISOString(), journal: journalAction.trim() ? [{ id: newId(), date: journalDate, action: journalAction.trim(), result: journalResult.trim() }, ...(draft.journal || [])] : draft.journal }
    try { await saveTask(next); setDraft(next); setBaseline(next); setJournalAction(''); setJournalResult(''); announce('Forschungsakte im Archiv gespeichert.') }
    catch (error) { announce(`Speichern fehlgeschlagen: ${(error as Error).message}`) }
    finally { setSaving(false) }
  }
  async function remove() {
    if (!draft || !window.confirm(`Forschungsakte „${draft.title}“ löschen?`)) return
    setSaving(true)
    try { await deleteTask(draft.id); setSelectedId(null); setDraft(null); setBaseline(null) }
    catch (error) { announce((error as Error).message) }
    finally { setSaving(false) }
  }
  function assess(id: string, values: Partial<SourceAssessment>) {
    if (!draft) return
    const existing = draft.sourceAssessments || []
    const previous = existing.find(item => item.documentId === id)
    const next: SourceAssessment = { documentId: id, citation: '', sourceForm: 'unknown', information: 'unknown', evidence: 'unknown', limits: '', ...previous, ...values }
    patch({ sourceAssessments: previous ? existing.map(item => item.documentId === id ? next : item) : [...existing, next] })
  }
  function addJournalEntry() {
    if (!draft || !journalAction.trim() || !journalDate) return
    patch({ journal: [{ id: newId(), date: journalDate, action: journalAction.trim(), result: journalResult.trim() }, ...(draft.journal || [])] })
    setJournalAction(''); setJournalResult('')
  }
  return <div className="content research-page">
    <div className="page-heading"><div><span className="overline accent">FORSCHUNGSARBEIT</span><h1>Forschungsakten</h1><p>Von der Frage über die Quellenprüfung zur begründeten Schlussfolgerung.</p></div></div>
    <div className="research-summary">{(['working', 'open', 'answered'] as const).map(status => <div key={status}><strong>{tasks.filter(task => task.status === status).length}</strong><span>{statuses[status]}</span></div>)}</div>
    <div className="research-create"><input aria-label="Neue Forschungsfrage" placeholder="Welche konkrete Frage möchtest du untersuchen?" value={newTitle} onChange={event => setNewTitle(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') void add() }} /><button className="primary-btn" disabled={saving || !newTitle.trim()} onClick={add}><Plus size={17} /> Forschungsakte anlegen</button></div>
    <div className="research-layout">
      <section className="research-index" aria-label="Forschungsakten auswählen"><div className="research-filter"><div className="search-field"><Search size={17} /><input aria-label="Forschungsakten durchsuchen" placeholder="Frage, Befund oder nächster Schritt" value={query} onChange={event => setQuery(event.target.value)} /></div><select aria-label="Forschungsstand filtern" value={filter} onChange={event => setFilter(event.target.value as typeof filter)}><option value="all">Alle Arbeitsstände</option>{Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div><div className="research-list">{visible.map(task => { const project = projects.find(item => item.id === task.projectId); return <button key={task.id} className={`research-item ${selectedId === task.id ? 'active' : ''}`} aria-current={selectedId === task.id ? 'true' : undefined} disabled={saving} onClick={() => select(task.id)}><span className="research-item-top"><small>{statuses[task.status]}{task.priority === 'high' ? ' · Priorität' : ''}</small><ArrowRight size={15} /></span><strong>{task.title}</strong><span>{task.documentIds.length} Quellen · {task.personIds.length} Personen</span>{project && <span className="research-next-preview">Projekt {project.code} · {project.name}</span>}{task.nextStep && <span className="research-next-preview">Nächster Schritt: {task.nextStep}</span>}</button> })}{!visible.length && <div className="work-empty"><BookOpenText size={24} /><strong>{tasks.length ? 'Keine passenden Akten' : 'Eine Frage ist der Anfang'}</strong><p>{tasks.length ? 'Passe Suchbegriff oder Arbeitsstand an.' : 'Lege oben deine erste Forschungsakte an.'}</p></div>}</div></section>
      {draft ? <section className="panel research-editor">
        <div className="research-editor-head"><div><span className="overline">{linkedProject ? `PROJEKTARBEIT · ${linkedProject.code}` : 'FORSCHUNGSAKTE'}</span><h2>{draft.title || 'Ohne Titel'}</h2>{linkedProject && openProject && <button className="text-link" onClick={() => openProject(linkedProject.id)}>Projekt öffnen <ArrowRight size={14} /></button>}</div><button className="icon-btn danger-quiet" aria-label="Forschungsakte löschen" disabled={saving} onClick={remove}><Trash2 size={16} /></button></div>
        <div className="research-steps" aria-label="Bearbeitungsstand">{researchReadiness(draft).map(item => <span key={item.label} className={item.complete ? 'complete' : ''}>{item.complete ? <CheckCircle2 size={14} /> : <Circle size={14} />}{item.label}</span>)}</div>
        <div className="work-tabs" aria-label="Bereiche der Forschungsakte">{tabs.map(([key, label]) => <button key={key} className={tab === key ? 'active' : ''} aria-pressed={tab === key} onClick={() => setTab(key)}>{label}{key === 'evidence' && <small>{draft.documentIds.length}</small>}</button>)}</div>
        <fieldset className="research-fieldset" disabled={saving}>
          {tab === 'question' && <div className="research-tab-body">
            <div className="section-intro"><h3>Fragestellung und Vorgehen</h3><p>Formuliere eine überprüfbare Frage. Halte deine Vermutung und die geplanten Rechercheschritte gesondert fest.</p></div>
            <div className="field"><label htmlFor="research-title">Titel der Akte</label><input id="research-title" value={draft.title} onChange={event => patch({ title: event.target.value })} /></div>
            <div className="field"><label htmlFor="research-question">Konkrete Forschungsfrage</label><textarea id="research-question" rows={3} value={draft.question} onChange={event => patch({ question: event.target.value })} placeholder="Wer, wann, wo? Welche Identität oder Beziehung soll geklärt werden?" />{linkedProject && <small>Diese Frage ist mit dem Projekt {linkedProject.code} verbunden. Änderungen werden beim Speichern auch im Projekt aktualisiert.</small>}</div>
            <div className="field"><label htmlFor="research-hypothesis">Arbeitshypothese</label><textarea id="research-hypothesis" rows={3} value={draft.hypothesis || ''} onChange={event => patch({ hypothesis: event.target.value })} placeholder="Welche Erklärung erscheint möglich und worauf beruht sie?" /></div>
            <div className="field"><label htmlFor="research-method">Rechercheplan</label><textarea id="research-method" rows={4} value={draft.method || ''} onChange={event => patch({ method: event.target.value })} placeholder="Welche Bestände, Zeiträume und Namensvarianten untersuchst du? Welche Quellen vergleichst du?" /></div>
            <div className="field-row"><div className="field"><label htmlFor="research-status">Arbeitsstand</label><select id="research-status" value={draft.status} onChange={event => patch({ status: event.target.value as ResearchStatus })}>{Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div><div className="field"><label htmlFor="research-priority">Priorität</label><select id="research-priority" value={draft.priority} onChange={event => patch({ priority: event.target.value as ResearchTask['priority'] })}><option value="normal">Normal</option><option value="high">Hoch</option></select></div></div>
            <div className="field"><label htmlFor="research-next">Nächster konkreter Schritt</label><textarea id="research-next" rows={2} value={draft.nextStep} onChange={event => patch({ nextStep: event.target.value })} placeholder="Eine ausführbare Aufgabe, z. B. Taufregister 1880–1885 im Bestand X durchsuchen." /></div>
            <h3>Betroffene Personen</h3><div className="research-add-link"><select aria-label="Person zur Akte hinzufügen" value={personToAdd} onChange={event => setPersonToAdd(event.target.value)}><option value="">Person auswählen</option>{people.filter(person => !draft.personIds.includes(person.id)).map(person => <option key={person.id} value={person.id}>{person.code} · {person.name}</option>)}</select><button className="secondary-btn" disabled={!personToAdd} onClick={() => { patch({ personIds: [...draft.personIds, personToAdd] }); setPersonToAdd('') }}><Plus size={15} /> Zuordnen</button></div>
            <div className="research-chips">{draft.personIds.map(id => { const person = people.find(item => item.id === id); return <span key={id}>{person ? `${person.code} · ${person.name}` : id}<button aria-label="Personenzuordnung entfernen" onClick={() => patch({ personIds: draft.personIds.filter(item => item !== id) })}>×</button></span> })}</div>
            {draft.personIds.length > 1 && <div className="identity-compare"><strong>Identitäten vergleichen</strong><p>Vergleiche Lebensdaten, Orte und Quellen bei gleichnamigen Personen.</p><div>{draft.personIds.map(id => { const person = people.find(item => item.id === id); return person && <article key={id}><small>{person.code}</small><b>{person.name}</b><span>Geburt: {person.birth.precision === 'unknown' ? 'unbekannt' : person.birth.value || 'unbekannt'}</span><span>Tod: {person.death.precision === 'unknown' ? 'unbekannt' : person.death.value || 'unbekannt'}</span><span>Ort: {person.birthPlace || person.residence || 'unbekannt'}</span></article> })}</div></div>}
          </div>}
          {tab === 'evidence' && <div className="research-tab-body">
            <div className="section-intro"><h3>Quellen prüfen und belegen</h3><p>Gib die Fundstelle bis zur Seite oder zum Blatt an. Der Aussagewert wird jeweils in Bezug auf deine Forschungsfrage beurteilt.</p></div>
            <div className="research-add-link"><select aria-label="Quelle zur Akte hinzufügen" value={documentToAdd} onChange={event => setDocumentToAdd(event.target.value)}><option value="">Quelle auswählen</option>{docs.filter(doc => !draft.documentIds.includes(doc.id)).map(doc => <option key={doc.id} value={doc.id}>{doc.code} · {doc.title}</option>)}</select><button className="secondary-btn" disabled={!documentToAdd} onClick={() => { patch({ documentIds: [...draft.documentIds, documentToAdd] }); setDocumentToAdd('') }}><Plus size={15} /> Zuordnen</button></div>
            <div className="source-criticism">{draft.documentIds.map((id, index) => {
              const doc = docs.find(item => item.id === id)
              const item = draft.sourceAssessments?.find(assessment => assessment.documentId === id)
              return <article className="source-assessment" key={id}>
                <div className="source-assessment-title"><span className="overline">BELEG {index + 1} · {doc?.code || 'QUELLE FEHLT'}</span><strong>{doc?.title || id}</strong>{doc && <button className="text-link" onClick={() => openDocument(doc)}>Quelle öffnen <ArrowRight size={14} /></button>}<button className="icon-btn" aria-label="Quelle aus der Akte entfernen" onClick={() => patch({ documentIds: draft.documentIds.filter(value => value !== id), sourceAssessments: draft.sourceAssessments?.filter(value => value.documentId !== id) })}><Trash2 size={14} /></button></div>
                <div className="field"><label htmlFor={`citation-${id}`}>Genaue Fundstelle / Quellenzitat</label><textarea id={`citation-${id}`} rows={2} value={item?.citation || ''} onChange={event => assess(id, { citation: event.target.value })} placeholder="Archiv, Bestand, Signatur, Blatt oder Seite" />{doc && <button className="text-link" onClick={() => assess(id, { citation: sourceCitation(doc) })}>Zitierangaben der Quelle übernehmen</button>}</div>
                <div className="field-row"><div className="field"><label htmlFor={`form-${id}`}>Überlieferungsform</label><select id={`form-${id}`} value={item?.sourceForm || 'unknown'} onChange={event => assess(id, { sourceForm: event.target.value as SourceAssessment['sourceForm'] })}><option value="unknown">Ungeklärt</option><option value="original">Original</option><option value="copy">Abschrift oder Kopie</option><option value="transcript">Edition / Transkription</option></select></div><div className="field"><label htmlFor={`information-${id}`}>Informationsnähe</label><select id={`information-${id}`} value={item?.information || 'unknown'} onChange={event => assess(id, { information: event.target.value as SourceAssessment['information'] })}><option value="unknown">Ungeklärt</option><option value="firsthand">Eigene Kenntnis / Augenzeugnis</option><option value="secondhand">Aus zweiter Hand</option></select></div><div className="field"><label htmlFor={`evidence-${id}`}>Aussagewert für die Frage</label><select id={`evidence-${id}`} value={item?.evidence || 'unknown'} onChange={event => assess(id, { evidence: event.target.value as SourceAssessment['evidence'] })}><option value="unknown">Noch nicht beurteilt</option><option value="direct">Direkter Beleg</option><option value="indirect">Indirekter Beleg</option><option value="negative">Negativbeleg</option></select></div></div>
                {item?.evidence === 'negative' && <p className="method-note">Begründe, warum ein Eintrag zu erwarten wäre und ob der untersuchte Bestand vollständig genug ist, um aus seinem Fehlen etwas abzuleiten.</p>}
                <div className="field"><label htmlFor={`limits-${id}`}>Aussage, Grenzen und Widersprüche</label><textarea id={`limits-${id}`} rows={4} value={item?.limits || ''} onChange={event => assess(id, { limits: event.target.value })} placeholder="Was trägt diese Quelle zur Frage bei? Wer gab die Auskunft? Was bleibt unsicher?" /></div>
              </article>
            })}{!draft.documentIds.length && <div className="work-empty"><BookOpenText size={25} /><strong>Eine Quelle zuordnen</strong><p>Du kannst anschließend ihre Fundstelle und Aussagekraft dokumentieren.</p></div>}</div>
          </div>}
          {tab === 'conclusion' && <div className="research-tab-body">
            <div className="section-intro"><h3>Befunde zusammenführen</h3><p>Beziehe dich auf die nummerierten Belege, beispielsweise [1] und [2]. Erläutere auch abweichende Angaben und alternative Erklärungen.</p></div>
            <div className="field"><label htmlFor="research-conflicts">Widersprüche und offene Punkte</label><textarea id="research-conflicts" rows={4} value={draft.conflicts || ''} onChange={event => patch({ conflicts: event.target.value })} placeholder="Welche Angaben passen nicht zusammen? Wie hast du Widersprüche geprüft?" /></div>
            <div className="field"><label htmlFor="research-finding">Begründete Schlussfolgerung</label><textarea id="research-finding" rows={8} value={draft.finding} onChange={event => patch({ finding: event.target.value })} placeholder="Leite deine Schlussfolgerung aus den Belegen ab. Halte gesicherte Angaben, Vermutungen und verbleibende Lücken fest." /></div>
            <div className="field"><label htmlFor="research-confidence">Deine Einordnung des Ergebnisses</label><select id="research-confidence" value={draft.confidence || 'open'} onChange={event => patch({ confidence: event.target.value as ResearchTask['confidence'] })}><option value="open">Offen – noch keine belastbare Antwort</option><option value="tentative">Vorläufig – weitere Prüfung erforderlich</option><option value="supported">Durch die dokumentierten Belege gestützt</option></select></div>
            <p className="method-note">Arbeitsstand und Aussagekraft sind getrennte Angaben. Eine abgeschlossene Akte kann ein vorläufiges oder offenes Ergebnis enthalten.</p>
          </div>}
          {tab === 'journal' && <div className="research-tab-body">
            <div className="section-intro"><h3>Recherche nachvollziehbar halten</h3><p>Dokumentiere Suchwege, geprüfte Bestände und erfolglose Suchen. So kannst du Arbeitsschritte später nachvollziehen.</p></div>
            <div className="journal-compose"><div className="field"><label htmlFor="journal-date">Recherchedatum</label><input id="journal-date" type="date" value={journalDate} onChange={event => setJournalDate(event.target.value)} /></div><div className="field"><label htmlFor="journal-action">Suchweg / Arbeitsschritt</label><textarea id="journal-action" rows={2} value={journalAction} onChange={event => setJournalAction(event.target.value)} placeholder="Bestand, Zeitraum, Suchbegriffe und geprüfte Seiten" /></div><div className="field"><label htmlFor="journal-result">Ergebnis, auch ohne Treffer</label><textarea id="journal-result" rows={2} value={journalResult} onChange={event => setJournalResult(event.target.value)} /></div><button className="secondary-btn" disabled={!journalAction.trim() || !journalDate} onClick={addJournalEntry}><Plus size={15} /> Eintrag zur Akte hinzufügen</button><small>Der Eintrag wird mit „Akte speichern“ dauerhaft gesichert.</small></div>
            <div className="journal-list">{(draft.journal || []).map(item => <article key={item.id}><div><time dateTime={item.date}>{item.date.split('-').reverse().join('.')}</time><button className="icon-btn" aria-label="Protokolleintrag entfernen" onClick={() => patch({ journal: draft.journal?.filter(entry => entry.id !== item.id) })}><Trash2 size={14} /></button></div><strong>{item.action}</strong><p>{item.result || 'Kein Ergebnis dokumentiert.'}</p></article>)}{!draft.journal?.length && <p className="soft-copy">Noch keine Rechercheschritte dokumentiert.</p>}</div>
          </div>}
        </fieldset>
        <div className="research-save"><button className="primary-btn" disabled={saving || !(changed || journalAction.trim()) || !draft.title.trim()} onClick={save}><Check size={16} /> {saving ? 'Speichere …' : 'Akte speichern'}</button><span role="status">{saving ? 'Speichervorgang läuft.' : changed || journalChanged ? 'Ungespeicherte Änderungen' : 'Im Archiv gespeichert'}</span><button className="secondary-btn" onClick={() => exportResearchReport(draft, docs)}><Download size={15} /> Forschungsakte exportieren</button></div>
      </section> : <section className="panel research-empty"><BookOpenText size={30} /><h2>Eine Forschungsakte auswählen</h2><p>Jede Akte verbindet Frage, Quellenprüfung, Auswertung und Protokoll. Beginne mit einer klar eingegrenzten Frage.</p><ol className="method-sequence"><li>Frage und Rechercheplan festhalten</li><li>Quellen mit genauer Fundstelle vergleichen</li><li>Widersprüche prüfen und Ergebnis begründen</li><li>Suchwege und offene Schritte dokumentieren</li></ol></section>}
    </div>
  </div>
}
