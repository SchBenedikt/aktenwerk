import { useDeferredValue, useMemo, useState } from 'react'
import { ArrowRight, Download, Plus, Search, X } from 'lucide-react'
import type { ArchiveDocument } from './storage'
import { sourceDescription, sourceGaps } from './sources'
import { exportCatalog } from './backup'

const labels = { captured: 'Erfasst', described: 'Beschrieben', transcribed: 'Transkribiert', verified: 'Geprüft' }
type Props = { docs: ArchiveDocument[]; kinds: string[]; query: string; setQuery: (query: string) => void; openSource: (doc: ArchiveDocument) => void; capture: () => void }
export default function SourceCatalog({ docs, kinds, query, setQuery, openSource, capture }: Props) {
  const [stage, setStage] = useState('all')
  const [kind, setKind] = useState('all')
  const [gap, setGap] = useState('all')
  const [sort, setSort] = useState('updated')
  const deferredQuery = useDeferredValue(query)
  const visible = useMemo(() => {
    const words = deferredQuery.trim().toLocaleLowerCase('de').split(/\s+/).filter(Boolean)
    return docs.filter(doc => {
      const meta = sourceDescription(doc)
      const text = [doc.code, doc.title, doc.kind, doc.year, doc.dateLabel, doc.place, doc.source, doc.reference, doc.summary, doc.notes, doc.people.join(' '), doc.tags.join(' '), ...Object.values(meta), ...doc.assets.flatMap(asset => [asset.name, asset.transcript, asset.ocrText, asset.notes])].join(' ').toLocaleLowerCase('de')
      return (stage === 'all' || doc.stage === stage) && (kind === 'all' || doc.kind === kind) && words.every(word => text.includes(word)) && (gap === 'all' || gap === 'provenance' && !meta.repository && !doc.source || gap === 'citation' && !doc.reference && !meta.citation || gap === 'review' && doc.assets.some(asset => asset.transcript.trim() && !asset.reviewedAt) || gap === 'transcript' && doc.assets.some(asset => !asset.transcript.trim()))
    }).sort((a, b) => sort === 'code' ? a.number - b.number : sort === 'title' ? a.title.localeCompare(b.title, 'de') : sort === 'year' ? ((a.dateStatus === 'unknown' ? '' : a.year) || '99999').localeCompare((b.dateStatus === 'unknown' ? '' : b.year) || '99999', 'de', { numeric: true }) || a.number - b.number : b.updatedAt.localeCompare(a.updatedAt))
  }, [docs, deferredQuery, stage, kind, gap, sort])
  const hasFilters = Boolean(query.trim() || stage !== 'all' || kind !== 'all' || gap !== 'all')
  function reset() { setQuery(''); setStage('all'); setKind('all'); setGap('all') }
  return <div className="content source-catalog">
    <div className="page-heading"><div><span className="overline accent">BESTAND ERSCHLIESSEN</span><h1>Quellenkatalog</h1><p>Suche im Bestand, prüfe Fundstellen und finde offene Erschließungsschritte.</p></div><button className="primary-btn" onClick={capture}><Plus size={17} /> Quelle erfassen</button></div>
    <div className="catalog-controls"><div className="search-field"><Search size={19} /><input id="archive-search" aria-label="Quellenkatalog durchsuchen" placeholder="Signatur, Name, Ort, Fundstelle oder Abschrift …" value={query} onChange={event => setQuery(event.target.value)} />{query && <button aria-label="Suche leeren" onClick={() => setQuery('')}><X size={15} /></button>}</div><div className="catalog-filters"><label>Arbeitsstand<select value={stage} onChange={event => setStage(event.target.value)}><option value="all">Alle</option>{Object.entries(labels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label><label>Quellentyp<select value={kind} onChange={event => setKind(event.target.value)}><option value="all">Alle</option>{kinds.map(value => <option key={value}>{value}</option>)}</select></label><label>Offene Arbeit<select value={gap} onChange={event => setGap(event.target.value)}><option value="all">Alle Quellen</option><option value="provenance">Herkunft ergänzen</option><option value="citation">Fundstelle ergänzen</option><option value="transcript">Abschrift erstellen</option><option value="review">Abschrift prüfen</option></select></label><label>Sortierung<select value={sort} onChange={event => setSort(event.target.value)}><option value="updated">Zuletzt bearbeitet</option><option value="code">Archiv-ID</option><option value="title">Titel</option><option value="year">Jahr</option></select></label></div></div>
    <div className="result-line"><span><strong>{visible.length}</strong> von {docs.length} Quellen{hasFilters && <button className="text-link" onClick={reset}>Filter zurücksetzen</button>}</span><button className="text-link" disabled={!visible.length} onClick={() => exportCatalog(visible)}><Download size={14} /> Treffer als CSV</button></div>
    {visible.length ? <div className="catalog-table-wrap"><table className="catalog-table"><thead><tr><th scope="col">Quelle / Archiv-ID</th><th scope="col">Datierung / Ort</th><th scope="col">Herkunft / Fundstelle</th><th scope="col">Abschrift</th><th scope="col">Arbeitsstand</th></tr></thead><tbody>{visible.map(doc => {
      const meta = sourceDescription(doc)
      const transcribed = doc.assets.filter(asset => asset.transcript.trim()).length
      const reviewed = doc.assets.filter(asset => asset.reviewedAt && asset.transcript.trim()).length
      return <tr key={doc.id}><td><button className="catalog-source" onClick={() => openSource(doc)}><span className="overline">{doc.code} · {doc.kind}</span><strong>{doc.title}</strong><small>{doc.assets.length} Dateien{doc.summary ? ` · ${doc.summary}` : ''}</small><ArrowRight size={15} /></button></td><td>{doc.dateStatus === 'unknown' ? 'Datierung offen' : `${doc.dateStatus === 'approx' ? 'ca. ' : ''}${doc.dateLabel || doc.year || 'Datierung offen'}`}<small>{doc.place || 'Ort offen'}</small></td><td>{meta.repository || doc.source || <span className="catalog-gap">Herkunft offen</span>}<small>{[meta.collection, doc.reference, meta.folio].filter(Boolean).join(' · ') || (meta.citation ? 'Eigenes Quellenzitat hinterlegt' : 'Fundstelle offen')}</small></td><td>{transcribed} / {doc.assets.length} transkribiert<small>{reviewed} am Original geprüft</small></td><td><span className={`status-pill ${doc.stage}`}>{labels[doc.stage] || 'Erfasst'}</span>{sourceGaps(doc).length > 0 && <small>{sourceGaps(doc).length} Ergänzungen offen</small>}</td></tr>
    })}</tbody></table></div> : <div className="work-empty panel"><Search size={30} /><h2>{docs.length ? 'Keine Quellen gefunden' : 'Noch keine Quellen erfasst'}</h2><p>{docs.length ? 'Passe die Suchbegriffe oder Filter an.' : 'Beginne mit einem Scan, Foto oder PDF und dokumentiere seine Herkunft.'}</p><button className="secondary-btn" onClick={docs.length ? reset : capture}>{docs.length ? 'Alle Quellen anzeigen' : 'Erste Quelle erfassen'}</button></div>}
  </div>
}
