import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ArrowRight, BookOpenText, CalendarDays, Plus, Search, Trash2, UsersRound } from 'lucide-react'
import type { ArchiveDocument } from './storage'
import type { DatePrecision, Person, Relation, RelationType } from './people'
import { connectedGroups, lifeLabel, personSort, yearOf } from './people'
import { newId } from './identity'
import { assetPreview } from './preview'

type Props = {
  people: Person[]; relations: Relation[]; docs: ArchiveDocument[]
  createPerson: (name: string) => Promise<Person>
  changePerson: (person: Person) => void
  deletePerson: (person: Person) => Promise<void>
  addRelation: (input: Omit<Relation, 'id' | 'createdAt'>) => Promise<void>
  deleteRelation: (id: string) => Promise<void>
  linkDocument: (doc: ArchiveDocument, personId: string, linked: boolean) => void
  openDocument: (doc: ArchiveDocument) => void
  announce: (message: string) => void
  saveState: 'saved' | 'saving' | 'error'
}
const split = (value: string) => value.split(',').map(item => item.trim()).filter(Boolean)
function PortraitPreview({ asset }: { asset?: ArchiveDocument['assets'][number] }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    setUrl('')
    if (!asset) return
    let alive = true
    let release: (() => void) | undefined
    assetPreview(asset).then(preview => { if (!alive) { preview.revoke(); return } setUrl(preview.url); release = preview.revoke }).catch(() => { if (alive) setUrl('') })
    return () => { alive = false; release?.() }
  }, [asset?.id, asset?.blob, asset?.remote, asset?.size, asset?.remoteUrl])
  return asset && url ? <img className="person-portrait" src={url} alt={`Profilbild aus ${asset.name}`} /> : <div className="person-portrait empty"><UsersRound size={35} /><span>Noch kein Bild ausgewählt</span></div>
}
function DateField({ label, value, onChange }: { label: string; value: Person['birth']; onChange: (value: Person['birth']) => void }) {
  return <div className="field"><label>{label}</label><div className="date-fields"><select aria-label={`${label} Genauigkeit`} value={value.precision} onChange={e => onChange({ ...value, precision: e.target.value as DatePrecision, value: value.value })}><option value="unknown">Unbekannt</option><option value="exact">Genau</option><option value="approx">Ungefähr</option><option value="range">Zeitraum</option></select><input aria-label={`${label} Angabe`} disabled={value.precision === 'unknown'} value={value.value} onChange={e => onChange({ ...value, value: e.target.value })} placeholder="z. B. 1887, ca. 1887 oder 1880–1890" /></div></div>
}
function TreeDiagram({ group, relations, open }: { group: Person[]; relations: Relation[]; open: (person: Person) => void }) {
  const groupIds = new Set(group.map(person => person.id))
  const edges = relations.filter(relation => groupIds.has(relation.fromId) && groupIds.has(relation.toId))
  const generation = new Map(group.map(person => [person.id, 0]))
  for (let pass = 0; pass < group.length; pass++) for (const edge of edges.filter(edge => edge.type === 'parent')) generation.set(edge.toId, Math.max(generation.get(edge.toId) || 0, (generation.get(edge.fromId) || 0) + 1))
  // Partners share a row when no parent path forces different generations.
  for (const edge of edges.filter(edge => edge.type === 'partner')) {
    const low = Math.min(generation.get(edge.fromId) || 0, generation.get(edge.toId) || 0)
    const high = Math.max(generation.get(edge.fromId) || 0, generation.get(edge.toId) || 0)
    if (low === 0 && high > 0) generation.set((generation.get(edge.fromId) || 0) === 0 ? edge.fromId : edge.toId, high)
  }
  const levels = Array.from(new Set(generation.values())).sort((a, b) => a - b)
  const maxColumns = Math.max(...levels.map(level => group.filter(person => generation.get(person.id) === level).length), 1)
  const width = Math.max(280, maxColumns * 230 + 28)
  const height = Math.max(170, levels.length * 164)
  const positions = new Map<string, { x: number; y: number }>()
  for (const [row, level] of levels.entries()) {
    const members = group.filter(person => generation.get(person.id) === level).sort(personSort)
    const start = (width - members.length * 230) / 2
    members.forEach((person, column) => positions.set(person.id, { x: start + column * 230 + 8, y: row * 164 + 14 }))
  }
  return <div className="tree-scroll"><svg className="tree-svg" viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label={`Stammbaum mit ${group.length} Personen`}>
    {edges.map(edge => { const a = positions.get(edge.fromId)!, b = positions.get(edge.toId)!; return edge.type === 'parent' ? <path key={edge.id} d={`M ${a.x + 103} ${a.y + 112} C ${a.x + 103} ${a.y + 138}, ${b.x + 103} ${b.y - 26}, ${b.x + 103} ${b.y}`} className="tree-parent" /> : <path key={edge.id} d={`M ${a.x + 206} ${a.y + 55} L ${b.x} ${b.y + 55}`} className="tree-partner" /> })}
    {group.map(person => { const pos = positions.get(person.id)!; return <g key={person.id} role="button" tabIndex={0} aria-label={`${person.name}, ${person.code}, Profil öffnen`} onClick={() => open(person)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') open(person) }} className="tree-node"><rect x={pos.x} y={pos.y} width="206" height="112" /><text x={pos.x + 13} y={pos.y + 24} className="tree-code">{person.code}</text><text x={pos.x + 13} y={pos.y + 53} className="tree-name">{person.name.length > 22 ? `${person.name.slice(0, 20)}…` : person.name}</text><text x={pos.x + 13} y={pos.y + 78} className="tree-life">{lifeLabel(person).slice(0, 29)}</text><text x={pos.x + 13} y={pos.y + 98} className="tree-place">{(person.birthPlace || person.residence || 'Ort unbekannt').slice(0, 30)}</text></g> })}
  </svg></div>
}
export default function PeoplePage({ people, relations, docs, createPerson, changePerson, deletePerson, addRelation, deleteRelation, linkDocument, openDocument, announce, saveState }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [tab, setTab] = useState<'directory' | 'tree' | 'timeline'>('directory')
  const [query, setQuery] = useState('')
  const [aliasDraft, setAliasDraft] = useState('')
  const [tagsDraft, setTagsDraft] = useState('')
  const [sourceQuery, setSourceQuery] = useState('')
  const [newName, setNewName] = useState('')
  const [creating, setCreating] = useState(false)
  const [relationTarget, setRelationTarget] = useState('')
  const [relationKind, setRelationKind] = useState<'parent' | 'child' | 'partner'>('parent')
  const [relationNote, setRelationNote] = useState('')
  const [relationSource, setRelationSource] = useState('')
  const selected = people.find(person => person.id === selectedId)
  useEffect(() => { const person = people.find(item => item.id === selectedId); setAliasDraft(person?.aliases.join(', ') || ''); setTagsDraft(person?.tags.join(', ') || ''); setSourceQuery('') }, [selectedId])
  const groups = useMemo(() => connectedGroups(people, relations), [people, relations])
  const filtered = people.filter(person => [person.name, person.code, ...person.aliases, person.birthPlace, person.deathPlace, person.occupation, person.residence, ...person.tags].join(' ').toLocaleLowerCase('de').includes(query.trim().toLocaleLowerCase('de'))).sort(personSort)
  async function addPerson() {
    if (!newName.trim()) return
    setCreating(true)
    try { const person = await createPerson(newName); setNewName(''); setSelectedId(person.id); announce(`${person.code} wurde angelegt.`) }
    catch (e) { announce(`Person anlegen: ${(e as Error).message}`) }
    finally { setCreating(false) }
  }
  async function addLink() {
    if (!selected || !relationTarget) return
    const type: RelationType = relationKind === 'partner' ? 'partner' : 'parent'
    const fromId = relationKind === 'child' ? relationTarget : selected.id
    const toId = relationKind === 'child' ? selected.id : relationTarget
    try { await addRelation({ fromId, toId, type, note: relationNote.trim(), documentIds: relationSource ? [relationSource] : [] }); setRelationTarget(''); setRelationNote(''); setRelationSource(''); announce('Beziehung gespeichert.') }
    catch (e) { announce((e as Error).message) }
  }
  if (selected) {
    const linkedDocs = docs.filter(doc => (doc.personIds || []).includes(selected.id))
    const imageChoices = docs.flatMap(doc => doc.assets.filter(asset => asset.type.startsWith('image/')).map(asset => ({ doc, asset })))
    const portrait = imageChoices.find(item => item.asset.id === selected.portraitAssetId)?.asset
    const related = relations.filter(relation => relation.fromId === selected.id || relation.toId === selected.id)
    const change = (patch: Partial<Person>) => changePerson({ ...selected, ...patch })
    return <div className="content person-page"><button className="back-link" onClick={() => setSelectedId(null)}><ArrowLeft size={17} /> Personen</button><div className="page-heading person-heading"><div><span className="overline accent">PERSONENPROFIL · {selected.code}</span><h1>{selected.name}</h1><p>{lifeLabel(selected)} · {selected.birthPlace || selected.residence || 'Ort unbekannt'}</p></div><button className="secondary-btn danger-quiet" onClick={async () => { if (!window.confirm(`Profil ${selected.code} samt Beziehungen löschen? Dokumente bleiben erhalten.`)) return; try { await deletePerson(selected); setSelectedId(null) } catch (e) { announce((e as Error).message) } }}><Trash2 size={16} /> Profil löschen</button></div>
      <div className={`save-indicator ${saveState}`}><BookOpenText size={15} /> {saveState === 'saving' ? 'Steckbrief wird gespeichert …' : saveState === 'error' ? 'Speichern fehlgeschlagen – bitte erneut bearbeiten' : 'Steckbrief im Archiv gesichert'}</div><div className="person-grid"><section className="panel person-editor"><span className="overline">STECKBRIEF</span><div className="field"><label htmlFor="person-name">Name oder Arbeitsname</label><input id="person-name" value={selected.name} onChange={e => change({ name: e.target.value })} /></div><div className="field"><label htmlFor="person-aliases">Weitere Namen / Schreibweisen</label><input id="person-aliases" value={aliasDraft} onChange={e => setAliasDraft(e.target.value)} onBlur={() => change({ aliases: split(aliasDraft) })} placeholder="Geburtsname, Spitzname, abweichende Schreibweise" /></div><div className="field-row"><DateField label="Geburt" value={selected.birth} onChange={birth => change({ birth })} /><DateField label="Tod" value={selected.death} onChange={death => change({ death })} /></div><div className="field-row"><div className="field"><label htmlFor="birth-place">Geburtsort</label><input id="birth-place" value={selected.birthPlace} onChange={e => change({ birthPlace: e.target.value })} /></div><div className="field"><label htmlFor="death-place">Sterbeort</label><input id="death-place" value={selected.deathPlace} onChange={e => change({ deathPlace: e.target.value })} /></div></div><div className="field-row"><div className="field"><label htmlFor="occupation">Beruf / Tätigkeit</label><input id="occupation" value={selected.occupation} onChange={e => change({ occupation: e.target.value })} /></div><div className="field"><label htmlFor="residence">Wohnort / Wirkungsort</label><input id="residence" value={selected.residence} onChange={e => change({ residence: e.target.value })} /></div></div><div className="field"><label htmlFor="person-tags">Schlagwörter</label><input id="person-tags" value={tagsDraft} onChange={e => setTagsDraft(e.target.value)} onBlur={() => change({ tags: split(tagsDraft) })} placeholder="durch Kommas trennen" /></div><div className="field"><label htmlFor="person-bio">Lebenslauf / Steckbrief</label><textarea id="person-bio" rows={7} value={selected.biography} onChange={e => change({ biography: e.target.value })} placeholder="Was weißt du über diese Person?" /></div><div className="field"><label htmlFor="person-notes">Unsicherheiten & Forschungsnotizen</label><textarea id="person-notes" rows={4} value={selected.notes} onChange={e => change({ notes: e.target.value })} placeholder="Vermutungen klar als solche kennzeichnen" /></div><div className="custom-fields"><div className="section-head"><h2>Weitere Angaben</h2><button className="text-link" onClick={() => change({ fields: [...selected.fields, { id: newId(), label: '', value: '' }] })}><Plus size={15} /> Feld</button></div>{selected.fields.map(field => <div className="custom-field" key={field.id}><input aria-label="Feldbezeichnung" placeholder="Bezeichnung" value={field.label} onChange={e => change({ fields: selected.fields.map(item => item.id === field.id ? { ...item, label: e.target.value } : item) })} /><input aria-label="Feldwert" placeholder="Angabe" value={field.value} onChange={e => change({ fields: selected.fields.map(item => item.id === field.id ? { ...item, value: e.target.value } : item) })} /><button aria-label="Feld entfernen" onClick={() => change({ fields: selected.fields.filter(item => item.id !== field.id) })}><Trash2 size={15} /></button></div>)}</div></section>
      <div className="person-side"><section className="panel portrait-panel"><span className="overline">BILD IM STECKBRIEF</span><PortraitPreview asset={portrait} /><div className="field"><label htmlFor="person-portrait">Bild aus einem Dokument</label><select id="person-portrait" value={selected.portraitAssetId} onChange={e => { change({ portraitAssetId: e.target.value }); const match = imageChoices.find(item => item.asset.id === e.target.value); if (match) linkDocument(match.doc, selected.id, true) }}><option value="">Kein Bild</option>{imageChoices.map(({ doc, asset }) => <option key={asset.id} value={asset.id}>{doc.code} · {asset.name}</option>)}</select></div></section><section className="panel"><span className="overline">QUELLEN</span><h2>Belegte Dokumente</h2><p className="soft-copy">Die Verknüpfung erfolgt über die Personen-ID. Gleiche Namen bleiben getrennte Profile.</p><div className="field"><label htmlFor="source-search">Dokument suchen</label><input id="source-search" value={sourceQuery} onChange={e => setSourceQuery(e.target.value)} placeholder="Titel oder Signatur" /></div><div className="source-list">{docs.filter(doc => [doc.title, doc.code].join(' ').toLocaleLowerCase('de').includes(sourceQuery.toLocaleLowerCase('de'))).map(doc => <label key={doc.id} className="source-choice"><input type="checkbox" checked={linkedDocs.some(item => item.id === doc.id)} onChange={e => linkDocument(doc, selected.id, e.target.checked)} /><span><strong>{doc.title}</strong><small>{doc.code} · {doc.year || 'Jahr unbekannt'}</small></span></label>)}{!docs.length && <p className="soft-copy">Noch keine Dokumente erfasst.</p>}</div></section><section className="panel"><span className="overline">BEZIEHUNGEN</span><h2>Familie & Verbindungen</h2><div className="relation-list">{related.map(relation => { const other = people.find(person => person.id === (relation.fromId === selected.id ? relation.toId : relation.fromId)); if (!other) return null; const label = relation.type === 'partner' ? 'Partnerschaft' : relation.fromId === selected.id ? 'Kind' : 'Elternteil'; return <div key={relation.id} className="relation-item"><button onClick={() => setSelectedId(other.id)}><strong>{other.name}</strong><small>{other.code} · {label}{relation.note ? ` · ${relation.note}` : ''}{relation.documentIds.length ? ` · Beleg: ${relation.documentIds.map(id => docs.find(doc => doc.id === id)?.code || '?').join(', ')}` : ''}</small></button><button aria-label="Beziehung entfernen" onClick={() => deleteRelation(relation.id).catch(e => announce((e as Error).message))}><Trash2 size={15} /></button></div> })}{!related.length && <p className="soft-copy">Noch keine Verbindung bekannt. Das Profil erscheint bis dahin im Zeitstrahl.</p>}</div><div className="relation-form"><div className="field"><label htmlFor="relation-kind">Beziehung</label><select id="relation-kind" value={relationKind} onChange={e => setRelationKind(e.target.value as typeof relationKind)}><option value="parent">Ist Elternteil von</option><option value="child">Ist Kind von</option><option value="partner">Ist Partner/in von</option></select></div><div className="field"><label htmlFor="relation-target">Andere Person</label><select id="relation-target" value={relationTarget} onChange={e => setRelationTarget(e.target.value)}><option value="">Person auswählen</option>{people.filter(person => person.id !== selected.id).sort(personSort).map(person => <option value={person.id} key={person.id}>{person.name} · {person.code} · {lifeLabel(person)}</option>)}</select></div><div className="field"><label htmlFor="relation-note">Hinweis zur Beziehung</label><input id="relation-note" value={relationNote} onChange={e => setRelationNote(e.target.value)} placeholder="z. B. vermutet, Heirat 1921" /></div><div className="field"><label htmlFor="relation-source">Beleg</label><select id="relation-source" value={relationSource} onChange={e => setRelationSource(e.target.value)}><option value="">Noch kein Beleg</option>{docs.map(doc => <option key={doc.id} value={doc.id}>{doc.code} · {doc.title}</option>)}</select></div><button className="secondary-btn" disabled={!relationTarget} onClick={addLink}><Plus size={16} /> Beziehung speichern</button></div></section>{linkedDocs.length > 0 && <section className="panel"><span className="overline">DOKUMENTE ÖFFNEN</span><div className="relation-list">{linkedDocs.map(doc => <button className="related-doc" key={doc.id} onClick={() => openDocument(doc)}>{doc.code} · {doc.title}<ArrowRight size={15} /></button>)}</div></section>}</div></div></div>
  }
  return <div className="content people-page"><div className="page-heading"><div><span className="overline accent">PERSONEN & FAMILIEN</span><h1>Personen</h1><p>Jeder Mensch erhält eine eigene ID – auch bei gleichem Namen oder ungeklärter Verwandtschaft.</p></div></div><div className="person-create"><input aria-label="Name oder Arbeitsname der neuen Person" placeholder="Name oder Arbeitsname" value={newName} onChange={e => setNewName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addPerson() }} /><button className="primary-btn" disabled={creating || !newName.trim()} onClick={addPerson}><Plus size={17} /> Steckbrief anlegen</button></div><div className="register-tabs">{([['directory','Steckbriefe'],['tree','Stammbaum'],['timeline','Zeitstrahl']] as const).map(([key,label]) => <button key={key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{label}</button>)}</div>
    {tab === 'directory' ? <><div className="search-field people-search"><Search size={18} /><input aria-label="Personen durchsuchen" value={query} onChange={e => setQuery(e.target.value)} placeholder="Name, ID, Ort, Beruf …" /></div><div className="people-grid">{filtered.map(person => <button key={person.id} className="person-card" onClick={() => setSelectedId(person.id)}><span className="person-monogram">{person.name.trim()[0]?.toLocaleUpperCase('de') || '?'}</span><span className="person-card-main"><small>{person.code}</small><strong>{person.name}</strong><span>{lifeLabel(person)}</span><em>{person.birthPlace || person.residence || 'Ort noch unbekannt'}</em></span><ArrowRight size={16} /></button>)}</div>{!filtered.length && <div className="empty-list"><UsersRound size={30} /><h2>{people.length ? 'Keine Treffer' : 'Noch keine Personen'}</h2><p>Ein Steckbrief kann auch mit einem vorläufigen Arbeitsnamen beginnen.</p></div>}</> : tab === 'tree' ? <div className="tree-area"><p className="soft-copy">Linien zeigen nur Beziehungen, die du ausdrücklich eingetragen hast. Gleiche Namen werden nicht automatisch verbunden.</p>{groups.connected.length ? groups.connected.map((group, index) => <section className="tree-group" key={group[0].id}><div className="section-head"><h2>Familiengruppe {index + 1}</h2><span>{group.length} Personen</span></div><TreeDiagram group={group} relations={relations} open={person => setSelectedId(person.id)} /></section>) : <div className="empty-list"><UsersRound size={30} /><h2>Noch keine Verbindungen</h2><p>Verbinde Personen in ihren Steckbriefen. Bis dahin findest du sie im Zeitstrahl.</p></div>}{groups.unconnected.length > 0 && <section className="unconnected"><h2>Ohne bekannte Verbindung</h2><p>Diese Personen bleiben eigenständig und sind im Zeitstrahl nach bekannten Datierungen angeordnet.</p><div className="unconnected-list">{groups.unconnected.map(person => <button key={person.id} onClick={() => setSelectedId(person.id)}>{person.name}<small>{person.code}</small></button>)}</div></section>}</div> : <div className="timeline-area"><p className="soft-copy">Bekannte oder ungefähre Geburtsjahre ordnen die Profile. Fehlt das Jahr, steht die Person in „Zeit noch offen“. Die Reihenfolge behauptet keine Verwandtschaft.</p>{[...people].sort(personSort).map(person => <button className={`timeline-person ${yearOf(person.birth) === null ? 'undated' : ''}`} key={person.id} onClick={() => setSelectedId(person.id)}><span className="timeline-year">{yearOf(person.birth) ?? 'Zeit offen'}</span><span className="timeline-marker" /><span className="timeline-copy"><strong>{person.name}</strong><small>{person.code} · {lifeLabel(person)} · {person.birthPlace || person.residence || 'Ort unbekannt'}</small></span><ArrowRight size={16} /></button>)}{!people.length && <div className="empty-list"><CalendarDays size={30} /><h2>Der Zeitstrahl ist noch leer</h2></div>}</div>}
  </div>
}
