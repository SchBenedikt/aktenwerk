import { useDeferredValue, useMemo, useState } from 'react'
import { ArrowRight, Copy, Download, Plus, Search, X } from 'lucide-react'
import type { ArchiveDocument } from './storage'
import { documentDate, documentDateSort } from './storage'
import type { Project, SourceCandidate } from './projects'
import { openCandidates } from './projects'
import { sourceCitation, sourceDescription, sourceGaps } from './sources'
import { exportCatalog } from './backup'

const labels = { captured: 'Erfasst', described: 'Beschrieben', transcribed: 'Transkribiert', verified: 'Geprüft' }
type Props = {
  docs: ArchiveDocument[]; projects: Project[]; kinds: string[]; query: string; setQuery: (query: string) => void
  openSource: (doc: ArchiveDocument) => void; openCandidate: (projectId: string, candidateId: string) => void; capture: () => void
  announce: (message: string) => void
}
type Entry =
  | { key: string; type: 'doc'; doc: ArchiveDocument; project?: Project }
  | { key: string; type: 'candidate'; candidate: SourceCandidate; project: Project }

export default function SourceCatalog({ docs, projects, kinds, query, setQuery, openSource, openCandidate, capture, announce }: Props) {
  const [stage, setStage] = useState('all')
  const [kind, setKind] = useState('all')
  const [projectFilter, setProjectFilter] = useState('all')
  const [gap, setGap] = useState('all')
  const [sort, setSort] = useState('updated')
  const deferredQuery = useDeferredValue(query)

  const projectOfDoc = useMemo(() => {
    const map = new Map<string, Project>()
    for (const project of projects) {
      for (const candidate of project.candidates) if (candidate.documentId) map.set(candidate.documentId, project)
    }
    for (const doc of docs) {
      const project = projects.find(item => item.id === doc.projectId)
      if (project) map.set(doc.id, project)
    }
    return map
  }, [docs, projects])

  const entries = useMemo<Entry[]>(() => [
    ...docs.map(doc => ({ key: `doc:${doc.id}`, type: 'doc' as const, doc, project: projectOfDoc.get(doc.id) })),
    ...openCandidates(projects).map(({ project, candidate }) => ({ key: `candidate:${project.id}:${candidate.id}`, type: 'candidate' as const, project, candidate })),
  ], [docs, projects, projectOfDoc])

  const allKinds = useMemo(() => Array.from(new Set([...kinds, ...projects.flatMap(project => project.candidates.map(candidate => candidate.kind))])).filter(Boolean).sort((a, b) => a.localeCompare(b, 'de')), [kinds, projects])
  const visible = useMemo(() => {
    const words = deferredQuery.trim().toLocaleLowerCase('de').split(/\s+/).filter(Boolean)
    return entries.filter(entry => {
      const meta = entry.type === 'doc' ? sourceDescription(entry.doc) : null
      const text = (entry.type === 'doc'
        ? [entry.doc.code, entry.doc.title, entry.doc.kind, entry.doc.year, entry.doc.dateISO, entry.doc.dateLabel, entry.doc.place, entry.doc.source, entry.doc.reference, entry.doc.summary, entry.doc.notes, entry.doc.people.join(' '), entry.doc.tags.join(' '), ...Object.values(meta!), ...entry.doc.assets.flatMap(asset => [asset.name, asset.transcript, asset.ocrText, asset.notes])]
        : [entry.candidate.code, entry.candidate.title, entry.candidate.kind, entry.candidate.repository, entry.candidate.collection, entry.candidate.reference, entry.candidate.folio, entry.candidate.creator, entry.candidate.dateLabel, entry.candidate.place, entry.candidate.language, entry.candidate.medium, entry.candidate.extent, entry.candidate.condition, entry.candidate.rights, entry.candidate.reliability, entry.candidate.citation, entry.candidate.url, entry.candidate.note, entry.project.code, entry.project.name])
        .join(' ').toLocaleLowerCase('de')
      const entryKind = entry.type === 'doc' ? entry.doc.kind : entry.candidate.kind
      const entryProject = entry.type === 'doc' ? (entry.project?.id || entry.doc.projectId || '') : entry.project.id
      const entryStage = entry.type === 'doc' ? entry.doc.stage : 'candidate'
      const gaps = entry.type === 'doc' ? sourceGaps(entry.doc) : [
        !entry.candidate.repository && !entry.candidate.collection ? 'provenance' : '',
        !entry.candidate.reference && !entry.candidate.citation ? 'citation' : '',
        'missing',
      ]
      return (stage === 'all' || entryStage === stage)
        && (kind === 'all' || entryKind === kind)
        && (projectFilter === 'all' || (projectFilter === 'none' ? !entryProject : entryProject === projectFilter))
        && words.every(word => text.includes(word))
        && (gap === 'all' || gaps.includes(gap) || (entry.type === 'doc' && gap === 'review' && entry.doc.assets.some(asset => asset.transcript.trim() && !asset.reviewedAt)) || (entry.type === 'doc' && gap === 'transcript' && entry.doc.assets.some(asset => !asset.transcript.trim())))
    }).sort((a, b) => {
      if (sort === 'code') return entryNumber(a) - entryNumber(b)
      if (sort === 'title') return entryTitle(a).localeCompare(entryTitle(b), 'de')
      if (sort === 'year') return entryYear(a).localeCompare(entryYear(b), 'de', { numeric: true }) || entryNumber(a) - entryNumber(b)
      return entryUpdated(a).localeCompare(entryUpdated(b))
    })
  }, [entries, deferredQuery, stage, kind, projectFilter, gap, sort])

  const hasFilters = Boolean(query.trim() || stage !== 'all' || kind !== 'all' || projectFilter !== 'all' || gap !== 'all')
  const candidateCount = entries.filter(entry => entry.type === 'candidate').length
  function reset() { setQuery(''); setStage('all'); setKind('all'); setProjectFilter('all'); setGap('all') }
  async function copyCitations() {
    const citations = visible.flatMap(entry => entry.type === 'doc' ? [sourceCitation(entry.doc)] : [])
    if (!citations.length) return
    try { await navigator.clipboard.writeText(citations.join('\n')); announce(`${citations.length} Zitate kopiert.`) }
    catch { announce('Die Zitierliste konnte nicht kopiert werden.'); }
  }
  return <div className="content source-catalog">
    <div className="page-heading"><div><span className="overline accent">BESTAND ERSCHLIESSEN</span><h1>Quellenkatalog</h1><p>Alle Quellen an einem Ort – erfasste Bestände mit Dateien und im Projekt vorgemerkte Quellen, die noch warten.</p></div><button className="primary-btn" onClick={capture}><Plus size={17} /> Quelle erfassen</button></div>
    <div className="catalog-controls"><div className="search-field"><Search size={19} /><input id="archive-search" aria-label="Quellenkatalog durchsuchen" placeholder="Signatur, Name, Ort, Projekt, Fundstelle oder Abschrift …" value={query} onChange={event => setQuery(event.target.value)} />{query && <button aria-label="Suche leeren" onClick={() => setQuery('')}><X size={15} /></button>}</div><div className="catalog-filters"><label>Arbeitsstand<select value={stage} onChange={event => setStage(event.target.value)}><option value="all">Alle</option>{Object.entries(labels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}<option value="candidate">Vorgemerkt (ohne Datei)</option></select></label><label>Quellentyp<select value={kind} onChange={event => setKind(event.target.value)}><option value="all">Alle</option>{allKinds.map(value => <option key={value}>{value}</option>)}</select></label><label>Projekt<select value={projectFilter} onChange={event => setProjectFilter(event.target.value)}><option value="all">Alle Projekte</option><option value="none">Ohne Projekt</option>{projects.map(project => <option key={project.id} value={project.id}>{project.code} · {project.name}</option>)}</select></label><label>Offene Arbeit<select value={gap} onChange={event => setGap(event.target.value)}><option value="all">Alle Quellen</option><option value="missing">Datei fehlt</option><option value="provenance">Herkunft ergänzen</option><option value="citation">Fundstelle ergänzen</option><option value="transcript">Abschrift erstellen</option><option value="review">Abschrift prüfen</option></select></label><label>Sortierung<select value={sort} onChange={event => setSort(event.target.value)}><option value="updated">Zuletzt bearbeitet</option><option value="code">Signatur</option><option value="title">Titel</option><option value="year">Jahr</option></select></label></div></div>
    <div className="result-line"><span><strong>{visible.length}</strong> von {entries.length} Quellen{candidateCount ? ` · ${candidateCount} vorgemerkt ohne Datei` : ''}{hasFilters && <button className="text-link" onClick={reset}>Filter zurücksetzen</button>}</span><button className="text-link" disabled={!visible.some(entry => entry.type === 'doc')} onClick={() => exportCatalog(visible.flatMap(entry => entry.type === 'doc' ? [entry.doc] : []))}><Download size={14} /> Erfasste Treffer als CSV</button><button className="text-link" disabled={!visible.some(entry => entry.type === 'doc')} onClick={() => void copyCitations()}><Copy size={14} /> Zitierliste kopieren</button></div>
    {visible.length ? <div className="catalog-table-wrap"><table className="catalog-table"><thead><tr><th scope="col">Quelle / Signatur</th><th scope="col">Datierung / Ort</th><th scope="col">Herkunft / Fundstelle</th><th scope="col">Datei / Abschrift</th><th scope="col">Arbeitsstand</th></tr></thead><tbody>{visible.map(entry => entry.type === 'doc' ? <DocRow key={entry.key} doc={entry.doc} project={entry.project} onOpen={() => openSource(entry.doc)} /> : <CandidateRow key={entry.key} candidate={entry.candidate} project={entry.project} onOpen={() => openCandidate(entry.project.id, entry.candidate.id)} />)}</tbody></table></div> : <div className="work-empty panel"><Search size={30} /><h2>{entries.length ? 'Keine Quellen gefunden' : 'Noch keine Quellen erfasst'}</h2><p>{entries.length ? 'Passe Suchbegriffe oder Filter an.' : 'Beginne mit einem Scan, Foto oder PDF oder lege eine Quelle direkt in einem Projekt an.'}</p><button className="secondary-btn" onClick={entries.length ? reset : capture}>{entries.length ? 'Alle Quellen anzeigen' : 'Erste Quelle erfassen'}</button></div>}
  </div>
}

function DocRow({ doc, project, onOpen }: { doc: ArchiveDocument; project?: Project; onOpen: () => void }) {
  const meta = sourceDescription(doc)
  const transcribed = doc.assets.filter(asset => asset.transcript.trim()).length
  const reviewed = doc.assets.filter(asset => asset.reviewedAt && asset.transcript.trim()).length
  return <tr><td><button className="catalog-source" onClick={onOpen}><span className="overline">{doc.code} · {doc.kind}</span><strong>{doc.title}</strong><small>{doc.assets.length} Dateien{project ? ` · Projekt ${project.code}` : ''}{doc.summary ? ` · ${doc.summary}` : ''}</small><ArrowRight size={15} /></button></td><td>{doc.dateStatus === 'unknown' ? 'Datierung offen' : `${doc.dateStatus === 'approx' ? 'ca. ' : ''}${documentDate(doc) || 'Datierung offen'}`}<small>{doc.place || 'Ort offen'}</small></td><td>{meta.repository || doc.source || <span className="catalog-gap">Herkunft offen</span>}<small>{[meta.collection, doc.reference, meta.folio].filter(Boolean).join(' · ') || (meta.citation ? 'Eigenes Quellenzitat hinterlegt' : 'Fundstelle offen')}</small></td><td>{transcribed} / {doc.assets.length} transkribiert<small>{reviewed} am Original geprüft</small></td><td><span className={`status-pill ${doc.stage}`}>{labels[doc.stage] || 'Erfasst'}</span>{sourceGaps(doc).length > 0 && <small>{sourceGaps(doc).length} Ergänzungen offen</small>}{project && <small>Projekt {project.code}</small>}</td></tr>
}

function CandidateRow({ candidate, project, onOpen }: { candidate: SourceCandidate; project: Project; onOpen: () => void }) {
  return <tr><td><button className="catalog-source" onClick={onOpen}><span className="overline">{candidate.code} · {candidate.kind}</span><strong>{candidate.title}</strong><small>Vorgemerkt in {project.code} · noch ohne Datei</small><ArrowRight size={15} /></button></td><td>{candidate.dateLabel || 'Datierung offen'}<small>{candidate.place || 'Ort offen'}</small></td><td>{candidate.repository || <span className="catalog-gap">Herkunft offen</span>}<small>{[candidate.collection, candidate.reference, candidate.folio].filter(Boolean).join(' · ') || (candidate.citation ? 'Eigenes Quellenzitat hinterlegt' : 'Fundstelle offen')}</small></td><td><span className="catalog-gap">Noch keine Datei</span><small>Metadaten im Projekt hinterlegt</small></td><td><span className="status-pill candidate">Vorgemerkt</span><small>Projekt {project.code}</small>{candidate.language && <small>{candidate.language}</small>}</td></tr>
}

function entryNumber(entry: Entry): number { return entry.type === 'doc' ? entry.doc.number : entry.candidate.number }
function entryTitle(entry: Entry): string { return entry.type === 'doc' ? entry.doc.title : entry.candidate.title }
function entryUpdated(entry: Entry): string { return entry.type === 'doc' ? entry.doc.updatedAt : entry.candidate.updatedAt }
function entryYear(entry: Entry): string {
  if (entry.type === 'candidate') return entry.candidate.dateLabel || ''
  return (entry.doc.dateStatus === 'unknown' ? '' : documentDateSort(entry.doc)) || '99999'
}
