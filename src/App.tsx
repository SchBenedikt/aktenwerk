import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Archive, ArrowDownToLine, ArrowLeft, ArrowRight, BookOpenText, CalendarDays, Camera,
  Check, CheckCircle2, ChevronLeft, ChevronRight, CircleHelp, Contrast, Download,
  FileImage, FilePlus2, FileText, Filter, FolderOpen, GripVertical, ImagePlus, Info,
  LayoutDashboard, LoaderCircle, MapPin, Plus, RotateCw, ScanText, Search, ListTodo,
  Settings2, Trash2, UploadCloud, UsersRound, X, ZoomIn, ZoomOut,
} from 'lucide-react'
import type { ArchiveDocument, Asset, IdFormat, Stage } from './storage'
import {
  addAssets, createDocument, DEFAULT_FORMAT, DEFAULT_TYPES, deleteDocument, formatCode, getDocumentTypes, getIdFormat,
  listDocuments, readLegacyArchive, removeLegacyArchive, restoreDocuments, saveDocument, saveDocumentTypes, saveIdFormat,
} from './storage'
import { applyBackup, buildBackup, exportBackup, exportCatalog, exportText, inspectBackup } from './backup'
import type { BackupPreview } from './backup'
import { connectWebDav, disconnectWebDav, remoteAddRelation, remoteCreatePerson, remoteCreateResearchTask, remoteDeletePerson, remoteDeleteRelation, remoteDeleteResearchTask, remoteListPeople, remoteListResearchTasks, remoteSavePerson, remoteSaveResearchTask, resetLocalArchive, saveBackupToWebDav, webdavStatus } from './remote'
import type { WebDavStatus } from './remote'
import { htrConnect, htrDisconnect, htrJob, htrStart, htrStatus } from './htr'
import type { HtrStatus } from './htr'
import type { LegacyArchive } from './storage'
import type { Person, Relation } from './people'
import PeoplePage from './PeoplePage'
import ResearchPage from './ResearchPage'
import type { ResearchTask } from './research'
import { blobSha256 } from './identity'

type Page = 'overview' | 'archive' | 'detail' | 'people' | 'register' | 'research' | 'settings'
type DetailTab = 'transcript' | 'metadata'
type ImportMode = 'one' | 'separate'
const STAGES: { value: Stage; label: string }[] = [
  { value: 'captured', label: 'Erfasst' },
  { value: 'described', label: 'Beschrieben' },
  { value: 'transcribed', label: 'Transkribiert' },
  { value: 'verified', label: 'Geprüft' },
]
const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf'
const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
const splitList = (value: string) => value.split(',').map(x => x.trim()).filter(Boolean)
const fileSize = (bytes: number) => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
const stageIndex = (stage: Stage) => STAGES.findIndex(item => item.value === stage)
const formatDate = (value: string) => new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(value))
const countWords = (value: string) => value.trim() ? value.trim().split(/\s+/).length : 0
const assetHasText = (asset: Asset) => Boolean(asset.transcript.trim())
function DocumentIcon({ doc }: { doc: ArchiveDocument }) {
  return doc.assets[0]?.type.startsWith('image/') ? <FileImage size={20} /> : <FileText size={20} />
}

function AssetPreview({
  doc, active, setActive, onMove, onDelete,
}: {
  doc: ArchiveDocument; active: number; setActive: (index: number) => void
  onMove: (direction: -1 | 1) => void; onDelete: () => void
}) {
  const asset = doc.assets[active]
  const [url, setUrl] = useState('')
  const [zoom, setZoom] = useState(1)
  const [rotation, setRotation] = useState(0)
  const [contrast, setContrast] = useState(false)
  useEffect(() => {
    if (!asset) { setUrl(''); return }
    const next = URL.createObjectURL(asset.blob)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [asset?.id, asset?.blob])
  useEffect(() => { setZoom(1); setRotation(0); setContrast(false) }, [asset?.id])
  return <section className="preview-card">
    <div className="preview-toolbar">
      <div className="preview-title"><span className="overline">ORIGINAL · SEITE {doc.assets.length ? active + 1 : 0} VON {doc.assets.length}</span><strong>{asset?.name || 'Noch keine Datei'}</strong></div>
      {asset && <a href={url} download={asset.name} className="icon-btn" aria-label="Originaldatei herunterladen" title="Originaldatei herunterladen"><Download size={18} /></a>}
    </div>
    <div className="preview-stage">
      {asset?.type.startsWith('image/') ? <img src={url} alt={`Scan ${active + 1}: ${asset.name}`} style={{ transform: `scale(${zoom}) rotate(${rotation}deg)`, filter: contrast ? 'grayscale(1) contrast(1.7)' : undefined }} />
        : asset?.type === 'application/pdf' ? <iframe src={url} title={asset.name} />
          : <div className="no-preview"><FileImage size={32} /><span>Füge ein Foto, einen Scan oder ein PDF hinzu.</span></div>}
    </div>
    {asset?.type.startsWith('image/') && <div className="image-tools" aria-label="Bildwerkzeuge">
      <button onClick={() => setZoom(z => Math.max(1, z - .25))} aria-label="Verkleinern"><ZoomOut size={18} /></button>
      <span>{Math.round(zoom * 100)} %</span>
      <button onClick={() => setZoom(z => Math.min(4, z + .25))} aria-label="Vergrößern"><ZoomIn size={18} /></button>
      <div className="tool-divider" />
      <button onClick={() => setRotation(r => (r + 90) % 360)} aria-label="Bild drehen"><RotateCw size={18} /></button>
      <button className={contrast ? 'active' : ''} onClick={() => setContrast(v => !v)} aria-label="Kontrast umschalten"><Contrast size={18} /></button>
    </div>}
    <div className="page-rail">
      <div className="page-rail-head"><span>SEITEN</span><span>{doc.assets.length} {doc.assets.length === 1 ? 'Datei' : 'Dateien'}</span></div>
      <div className="page-list">{doc.assets.map((item, index) => <button className={`page-item ${index === active ? 'active' : ''}`} key={item.id} onClick={() => setActive(index)} title={item.name}><span className="page-number">{String(index + 1).padStart(2, '0')}</span>{item.type.startsWith('image/') ? <FileImage size={17} /> : <FileText size={17} />}<span className="page-file-name">{item.name}</span>{assetHasText(item) && <Check size={15} />}</button>)}</div>
      {asset && <div className="page-management"><button onClick={() => onMove(-1)} disabled={active === 0}><ChevronLeft size={16} /> Nach links</button><button onClick={() => onMove(1)} disabled={active === doc.assets.length - 1}>Nach rechts <ChevronRight size={16} /></button><button className="danger-quiet" onClick={onDelete}><Trash2 size={16} /> Seite entfernen</button></div>}
    </div>
  </section>
}

export default function App() {
  const [docs, setDocs] = useState<ArchiveDocument[]>([])
  const docsRef = useRef<ArchiveDocument[]>([])
  const [idFormat, setIdFormat] = useState<IdFormat>(DEFAULT_FORMAT)
  const [davStatus, setDavStatus] = useState<WebDavStatus>({ connected: false, mode: 'local' })
  const [davForm, setDavForm] = useState({ url: '', folder: 'Aktenwerk', username: '', password: '' })
  const [legacy, setLegacy] = useState<LegacyArchive | null>(null)
  const [legacyError, setLegacyError] = useState('')
  const [people, setPeople] = useState<Person[]>([])
  const peopleRef = useRef<Person[]>([])
  const [relations, setRelations] = useState<Relation[]>([])
  const [researchTasks, setResearchTasks] = useState<ResearchTask[]>([])
  const researchRef = useRef<ResearchTask[]>([])
  const [kinds, setKinds] = useState<string[]>(DEFAULT_TYPES)
  const [newKind, setNewKind] = useState('')
  const [editingKind, setEditingKind] = useState<string | null>(null)
  const [editingKindValue, setEditingKindValue] = useState('')
  const [formatDraft, setFormatDraft] = useState<IdFormat>(DEFAULT_FORMAT)
  const [page, setPage] = useState<Page>('overview')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [activeAsset, setActiveAsset] = useState(0)
  const [detailTab, setDetailTab] = useState<DetailTab>('transcript')
  const [showImport, setShowImport] = useState(false)
  const [pendingBackup, setPendingBackup] = useState<BackupPreview | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [kindFilter, setKindFilter] = useState('all')
  const [toast, setToast] = useState('')
  const [archiveError, setArchiveError] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [htrBusy, setHtrBusy] = useState(false)
  const [htrProgress, setHtrProgress] = useState('')
  const [htrConnection, setHtrConnection] = useState<HtrStatus>({ connected: false })
  const [htrCredentials, setHtrCredentials] = useState({ username: '', password: '' })
  const [htrModel, setHtrModel] = useState(36508)
  const [ready, setReady] = useState(false)
  const [peopleInput, setPeopleInput] = useState('')
  const [tagsInput, setTagsInput] = useState('')
  const backupInput = useRef<HTMLInputElement>(null)
  const addPagesInput = useRef<HTMLInputElement>(null)
  const saveQueue = useRef(Promise.resolve())
  const saveVersion = useRef(0)
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved')
  const selected = docs.find(doc => doc.id === selectedId) || null
  useEffect(() => { window.scrollTo(0, 0) }, [page])
  const currentAsset = selected?.assets[activeAsset]

  function assignDocs(next: ArchiveDocument[]) { docsRef.current = next; setDocs(next) }
  function announce(message: string) { setToast(message); window.setTimeout(() => setToast(''), 5000) }
  async function loadRemote() {
    const [found, format, types, peopleData, researchData] = await Promise.all([listDocuments(), getIdFormat(), getDocumentTypes(), remoteListPeople(), remoteListResearchTasks()])
    assignDocs(found); setIdFormat(format); setFormatDraft(format); setKinds(types)
    peopleRef.current = peopleData.people; setPeople(peopleData.people); setRelations(peopleData.relations)
    researchRef.current = researchData; setResearchTasks(researchData)
  }
  async function transferLegacy(old: LegacyArchive, target: 'local' | 'webdav' | 'cloud') {
    await restoreDocuments(old.documents, old.idFormat, old.documentTypes)
    const remoteDocs = await listDocuments()
    for (const original of old.documents) {
      const remote = remoteDocs.find(doc => doc.id === original.id)
      if (!remote || remote.assets.length !== original.assets.length) throw new Error(`Übertragung von ${original.code} nicht vollständig. Browserbestand bleibt erhalten.`)
      for (const asset of original.assets) {
        const copy = remote.assets.find(item => item.id === asset.id)
        if (!copy || copy.transcript !== asset.transcript || copy.ocrText !== asset.ocrText || copy.notes !== asset.notes) throw new Error(`Text oder Datei ${asset.name} wurde nicht vollständig übertragen.`)
        const originalHash = await blobSha256(asset.blob)
        const remoteHash = await blobSha256(copy.blob)
        if (originalHash !== remoteHash) throw new Error(`Prüfsumme für ${asset.name} stimmt nicht.`)
      }
    }
    const peopleData = await remoteListPeople()
    const backup = await buildBackup(remoteDocs, await getIdFormat(), undefined, await getDocumentTypes(), peopleData.people, peopleData.relations, await remoteListResearchTasks())
    await saveBackupToWebDav(backup)
    await removeLegacyArchive()
    setLegacy(null)
    announce(`${old.documents.length} Dokumente samt Abschriften und Originalen ins ${target === 'webdav' ? 'WebDAV' : target === 'cloud' ? 'Cloud-Archiv' : 'Serverarchiv'} übertragen und geprüft. Der alte Browserspeicher wurde entfernt.`)
  }
  useEffect(() => {
    htrStatus().then(setHtrConnection).catch(() => {})
    Promise.all([webdavStatus(), readLegacyArchive().catch(error => { setLegacyError((error as Error).message); return null })]).then(async ([status, old]) => {
      setDavStatus(status); setLegacy(old)
      if (!status.connected) { setArchiveError('Der Archivspeicher ist noch nicht eingerichtet.'); setPage('settings'); return }
      if (old) try { await transferLegacy(old, status.mode) } catch (error) { announce(`Alter Browserbestand: ${(error as Error).message}`) }
      await loadRemote()
    }).catch(error => { setPage('settings'); setArchiveError((error as Error).message) }).finally(() => setReady(true))
  }, [])
  async function refresh() { assignDocs(await listDocuments()) }
  async function refreshPeople() { const data = await remoteListPeople(); peopleRef.current = data.people; setPeople(data.people); setRelations(data.relations) }
  async function refreshResearch() { const tasks = await remoteListResearchTasks(); researchRef.current = tasks; setResearchTasks(tasks) }
  function openDoc(doc: ArchiveDocument, tab: DetailTab = 'transcript') {
    setPeopleInput(doc.people.join(', ')); setTagsInput(doc.tags.join(', '))
    setSelectedId(doc.id); setActiveAsset(0); setDetailTab(tab); setPage('detail')
    window.scrollTo(0, 0)
  }
  function mutate(id: string, patch: Partial<ArchiveDocument>) {
    const next = docsRef.current.map(doc => doc.id === id ? { ...doc, ...patch, updatedAt: new Date().toISOString() } : doc)
    const changed = next.find(doc => doc.id === id)
    if (!changed) return
    assignDocs(next)
    const version = ++saveVersion.current
    setSaveState('saving')
    saveQueue.current = saveQueue.current.then(() => saveDocument(changed)).then(() => { if (version === saveVersion.current) setSaveState('saved') }).catch(e => { setSaveState('error'); announce(`Speichern fehlgeschlagen: ${e.message}`) })
  }
  function mutateAsset(doc: ArchiveDocument, assetId: string, patch: Partial<Asset>) {
    const latest = docsRef.current.find(item => item.id === doc.id) || doc
    mutate(doc.id, { assets: latest.assets.map(asset => asset.id === assetId ? { ...asset, ...patch } : asset) })
  }
  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('de-DE')
    return docs.filter(doc => (filter === 'all' || doc.stage === filter) && (kindFilter === 'all' || doc.kind === kindFilter) && (!q || [
      doc.code, doc.title, doc.kind, doc.dateLabel, doc.year, doc.place, doc.source,
      doc.reference, doc.summary, doc.notes, doc.transcript, doc.ocrText,
      ...doc.people, ...doc.tags, ...doc.assets.flatMap(asset => [asset.name, asset.transcript, asset.ocrText, asset.notes]),
    ].join(' ').toLocaleLowerCase('de-DE').includes(q)))
  }, [docs, query, filter, kindFilter])
  const counts = {
    total: docs.length,
    pages: docs.reduce((n, doc) => n + doc.assets.length, 0),
    open: docs.filter(doc => doc.stage !== 'verified').length,
    verified: docs.filter(doc => doc.stage === 'verified').length,
    transcribed: docs.reduce((n, doc) => n + doc.assets.filter(assetHasText).length, 0),
  }
  async function handleCreate(files: File[], values: Partial<ArchiveDocument>, mode: ImportMode) {
    setBusy(true)
    try {
      let first: ArchiveDocument | null = null
      if (mode === 'separate' && files.length > 1) {
        for (const file of files) {
          const created = await createDocument([file], { ...values, title: file.name.replace(/\.[^.]+$/, '').replace(/[_-]/g, ' ') })
          first ||= created
        }
      } else first = await createDocument(files, values)
      await refresh(); setIdFormat(await getIdFormat()); setShowImport(false)
      if (first) openDoc(first)
      announce(mode === 'separate' && files.length > 1 ? `${files.length} Dokumente erfasst.` : `${first?.code} wurde angelegt.`)
    } catch (e) { announce(`Erfassen fehlgeschlagen: ${(e as Error).message}`) }
    finally { setBusy(false) }
  }
  async function handleDelete(doc: ArchiveDocument) {
    if (!window.confirm(`${doc.code} einschließlich aller Dateien und Abschriften endgültig löschen?`)) return
    try { await saveQueue.current; await deleteDocument(doc.id); await refresh(); await refreshResearch(); setSelectedId(null); setPage('archive'); announce(`${doc.code} wurde gelöscht.`) }
    catch (e) { announce(`Löschen fehlgeschlagen: ${(e as Error).message}`) }
  }
  async function handleAddPages(files: FileList | null) {
    if (!selected || !files?.length) return
    const accepted = Array.from(files).filter(file => ACCEPTED_TYPES.includes(file.type))
    if (!accepted.length) { announce('Bitte JPEG, PNG, WebP oder PDF wählen.'); return }
    try {
      await saveQueue.current
      const latest = docsRef.current.find(doc => doc.id === selected.id)!
      const updated = await addAssets(latest, accepted)
      await refresh(); setActiveAsset(updated.assets.length - accepted.length)
      announce(`${accepted.length} ${accepted.length === 1 ? 'Seite' : 'Seiten'} hinzugefügt.`)
    } catch (e) { announce(`Hinzufügen fehlgeschlagen: ${(e as Error).message}`) }
    if (addPagesInput.current) addPagesInput.current.value = ''
  }
  function moveAsset(direction: -1 | 1) {
    if (!selected) return
    const nextIndex = activeAsset + direction
    if (nextIndex < 0 || nextIndex >= selected.assets.length) return
    const assets = [...selected.assets]
    ;[assets[activeAsset], assets[nextIndex]] = [assets[nextIndex], assets[activeAsset]]
    mutate(selected.id, { assets }); setActiveAsset(nextIndex)
  }
  function removeAsset() {
    if (!selected || !currentAsset) return
    if (!window.confirm(`Seite „${currentAsset.name}“ samt Abschrift endgültig entfernen?`)) return
    mutate(selected.id, { assets: selected.assets.filter(asset => asset.id !== currentAsset.id) })
    setActiveAsset(index => Math.max(0, Math.min(index, selected.assets.length - 2)))
  }
  async function handleHtr() {
    if (!selected || !currentAsset || !htrConnection.connected) return
    if (!['image/jpeg', 'image/png'].includes(currentAsset.type)) { announce('Für HTR bitte ein JPEG- oder PNG-Bild auswählen.'); return }
    if (currentAsset.blob.size > 20 * 1024 * 1024) { announce('Das Bild darf höchstens 20 MB groß sein.'); return }
    setHtrBusy(true); setHtrProgress('Bild wird übertragen …')
    try {
      const job = await htrStart(currentAsset.blob, htrModel)
      if (!job.processId) throw new Error('Keine Vorgangs-ID erhalten.')
      let result = job
      for (let attempt = 0; attempt < 120; attempt++) {
        if (['FINISHED', 'COMPLETED', 'SUCCESS'].includes(result.status.toUpperCase())) break
        if (['FAILED', 'ERROR', 'CANCELED', 'CANCELLED'].includes(result.status.toUpperCase())) throw new Error(result.message || 'Texterkennung fehlgeschlagen.')
        setHtrProgress(`Handschrift wird gelesen · ${result.status || 'in Bearbeitung'}`)
        await new Promise(resolve => window.setTimeout(resolve, 3000))
        result = await htrJob(job.processId)
      }
      if (!['FINISHED', 'COMPLETED', 'SUCCESS'].includes(result.status.toUpperCase())) throw new Error('Zeitlimit erreicht. Der Vorgang kann bei Transkribus noch laufen.')
      const latest = docsRef.current.find(doc => doc.id === selected.id)!
      const asset = latest.assets.find(item => item.id === currentAsset.id)!
      mutateAsset(latest, asset.id, { ocrText: result.text?.trim() || '' })
      announce(result.text?.trim() ? 'HTR-Entwurf übernommen. Bitte Wort für Wort am Original prüfen.' : 'Erkennung beendet, aber ohne lesbaren Text. Prüfe das Bild oder wähle ein anderes Modell.')
    } catch (e) { announce(`Handschriftenerkennung: ${(e as Error).message}`) }
    finally { setHtrBusy(false); setHtrProgress('') }
  }
  async function connectHtr() {
    setBusy(true)
    try { setHtrConnection(await htrConnect(htrCredentials.username, htrCredentials.password)); setHtrCredentials({ username: '', password: '' }); announce('Transkribus verbunden.') }
    catch (e) { announce((e as Error).message) }
    finally { setBusy(false) }
  }
  async function disconnectHtr() {
    try { setHtrConnection(await htrDisconnect()); announce('Transkribus getrennt.') }
    catch (e) { announce((e as Error).message) }
  }
  async function handleExport() {
    setBusy(true); setProgress(0)
    try { await saveQueue.current; await exportBackup(docsRef.current, idFormat, setProgress, kinds, peopleRef.current, relations, researchRef.current); announce('Vollständiges Backup wurde heruntergeladen.') }
    catch (e) { announce(`Export fehlgeschlagen: ${(e as Error).message}`) }
    finally { setBusy(false) }
  }
  async function handleWebDavBackup() {
    setBusy(true); setProgress(0)
    try {
      await saveQueue.current
      const blob = await buildBackup(docsRef.current, idFormat, setProgress, kinds, peopleRef.current, relations, researchRef.current)
      const saved = await saveBackupToWebDav(blob)
      announce(`Vollbackup im aktiven Archiv gespeichert: ${saved.path}`)
    } catch (e) { announce(`WebDAV-Backup fehlgeschlagen: ${(e as Error).message}`) }
    finally { setBusy(false) }
  }
  async function handleInspectBackup(file?: File) {
    if (!file) return
    setBusy(true); setProgress(0)
    try { setPendingBackup(await inspectBackup(file, setProgress)) }
    catch (e) { announce(`Backup konnte nicht gelesen werden: ${(e as Error).message}`) }
    finally { setBusy(false); if (backupInput.current) backupInput.current.value = '' }
  }
  async function handleApplyBackup() {
    if (!pendingBackup) return
    setBusy(true)
    try {
      await saveQueue.current
      const result = await applyBackup(pendingBackup)
      await refresh(); await refreshPeople(); await refreshResearch(); const format = await getIdFormat(); setIdFormat(format); setFormatDraft(format); setKinds(await getDocumentTypes())
      setPendingBackup(null)
      announce(`Importiert: ${result.added} neu, ${result.replaced} aktualisiert${result.renumbered ? `, ${result.renumbered} neu nummeriert` : ''}.`)
    } catch (e) { announce(`Import fehlgeschlagen: ${(e as Error).message}`) }
    finally { setBusy(false) }
  }
  async function handleSaveFormat() {
    setBusy(true)
    try {
      await saveQueue.current
      const saved = await saveIdFormat(formatDraft)
      setIdFormat(saved); setFormatDraft(saved); await refresh()
      announce('Signaturformat wurde für alle Dokumente aktualisiert.')
    } catch (e) { announce(`Signaturformat: ${(e as Error).message}`) }
    finally { setBusy(false) }
  }
  async function addKind() {
    try { setKinds(await saveDocumentTypes([...kinds, newKind])); setNewKind(''); announce('Dokumenttyp hinzugefügt.') }
    catch (e) { announce((e as Error).message) }
  }
  async function renameKind() {
    if (!editingKind) return
    try {
      const updated = kinds.map(kind => kind === editingKind ? editingKindValue.trim() : kind)
      setKinds(await saveDocumentTypes(updated, { from: editingKind, to: editingKindValue.trim() }))
      await refresh(); setEditingKind(null); announce('Dokumenttyp umbenannt.')
    } catch (e) { announce((e as Error).message) }
  }
  async function removeKind(kind: string) {
    if (docs.some(doc => doc.kind === kind)) { announce('Dieser Typ wird noch von Dokumenten verwendet. Benenne ihn um oder ändere zuerst diese Dokumente.'); return }
    try { setKinds(await saveDocumentTypes(kinds.filter(item => item !== kind))); announce('Dokumenttyp entfernt.') }
    catch (e) { announce((e as Error).message) }
  }
  async function connectDav() {
    setBusy(true)
    let switched = false
    try {
      await saveQueue.current
      if (legacy) await transferLegacy(legacy, 'local')
      const localDocs = await listDocuments()
      const localPeople = await remoteListPeople()
      const localTasks = await remoteListResearchTasks()
      const localFormat = await getIdFormat()
      const localTypes = await getDocumentTypes()
      const status = await connectWebDav(davForm)
      switched = true
      if (localDocs.length || localPeople.people.length || localTasks.length) {
        await restoreDocuments(localDocs, localFormat, localTypes, localPeople.people, localPeople.relations, localTasks)
        const [verifiedDocs, verifiedPeople, verifiedTasks] = await Promise.all([listDocuments(), remoteListPeople(), remoteListResearchTasks()])
        for (const original of localDocs) {
          const copy = verifiedDocs.find(doc => doc.id === original.id)
          if (!copy || copy.assets.length !== original.assets.length || copy.title !== original.title) throw new Error(`Dokument ${original.code} wurde nicht vollständig übertragen.`)
          for (const asset of original.assets) {
            const transferred = copy.assets.find(item => item.id === asset.id)
            if (!transferred || transferred.transcript !== asset.transcript || transferred.ocrText !== asset.ocrText || transferred.notes !== asset.notes || await blobSha256(transferred.blob) !== await blobSha256(asset.blob)) throw new Error(`Datei ${asset.name} wurde nicht vollständig übertragen.`)
          }
        }
        if (localPeople.people.some(person => !verifiedPeople.people.some(copy => copy.id === person.id && copy.name === person.name && copy.biography === person.biography)) || localPeople.relations.some(relation => !verifiedPeople.relations.some(copy => copy.id === relation.id)) || localTasks.some(task => !verifiedTasks.some(copy => copy.id === task.id && copy.question === task.question))) throw new Error('Personen, Beziehungen oder Forschungsfragen wurden nicht vollständig übertragen.')
        const backup = await buildBackup(verifiedDocs, await getIdFormat(), undefined, await getDocumentTypes(), verifiedPeople.people, verifiedPeople.relations, verifiedTasks)
        await saveBackupToWebDav(backup)
        await resetLocalArchive()
      }
      setDavStatus(status)
      setDavForm(form => ({ ...form, password: '' }))
      await loadRemote()
      setPage('overview')
      announce('WebDAV verbunden. Der Serverbestand wurde geprüft und übertragen.')
    } catch (e) {
      if (switched) { await disconnectWebDav().catch(() => {}); setDavStatus({ connected: true, mode: 'local' }); await loadRemote().catch(() => {}) }
      announce(`WebDAV: ${(e as Error).message}. Der Serverbestand bleibt erhalten.`)
    }
    finally { setBusy(false) }
  }
  async function useRemoteArchive() {
    try { await saveQueue.current; await loadRemote(); announce('Archiv neu geladen.') }
    catch (e) { announce((e as Error).message) }
  }
  async function disconnectDav() {
    await saveQueue.current
    try { await disconnectWebDav(); setDavStatus({ connected: true, mode: 'local' }); await loadRemote(); setPage('settings'); announce('WebDAV getrennt. Das Serverarchiv ist wieder aktiv.') }
    catch (e) { announce((e as Error).message) }
  }
  async function createPerson(name: string): Promise<Person> {
    await saveQueue.current
    const person = await remoteCreatePerson(name)
    await refreshPeople()
    return person
  }
  function changePerson(person: Person) {
    peopleRef.current = peopleRef.current.map(item => item.id === person.id ? person : item)
    setPeople(peopleRef.current)
    const version = ++saveVersion.current
    setSaveState('saving')
    saveQueue.current = saveQueue.current.then(() => remoteSavePerson(person)).then(() => { if (version === saveVersion.current) setSaveState('saved') }).catch(e => { setSaveState('error'); announce(`Steckbrief speichern: ${e.message}`) })
  }
  async function deletePerson(person: Person) {
    await saveQueue.current; await remoteDeletePerson(person.id); await refreshPeople(); await refresh(); await refreshResearch()
    announce(`${person.code} wurde gelöscht.`)
  }
  async function addRelation(input: Omit<Relation, 'id' | 'createdAt'>) {
    await saveQueue.current; await remoteAddRelation(input); await refreshPeople()
  }
  async function deleteRelation(id: string) {
    await saveQueue.current; await remoteDeleteRelation(id); await refreshPeople()
  }
  async function createResearchTask(title: string) {
    await saveQueue.current
    const task = await remoteCreateResearchTask(title)
    await refreshResearch()
    return task
  }
  async function saveResearchTask(task: ResearchTask) {
    await saveQueue.current
    await remoteSaveResearchTask(task)
    await refreshResearch()
  }
  async function deleteResearchTask(id: string) {
    await saveQueue.current
    await remoteDeleteResearchTask(id)
    await refreshResearch()
  }
  function linkDocument(doc: ArchiveDocument, personId: string, linked: boolean) {
    mutate(doc.id, { personIds: linked ? Array.from(new Set([...(doc.personIds || []), personId])) : (doc.personIds || []).filter(id => id !== personId) })
  }

  return <div className="app-shell">
    <aside className="sidebar">
      <button className="brand" onClick={() => setPage('overview')}><div className="brand-mark"><Archive size={22} strokeWidth={1.8} /></div><div><strong>aktenwerk<span>.</span></strong><small>FAMILIENARCHIV</small></div></button>
      <div className="nav-caption">ARCHIV</div>
      <nav>
        <button className={page === 'overview' ? 'active' : ''} onClick={() => setPage('overview')}><LayoutDashboard size={18} /> Übersicht</button>
        <button className={page === 'archive' || page === 'detail' ? 'active' : ''} onClick={() => setPage('archive')}><FolderOpen size={18} /> Dokumente <span className="nav-count">{docs.length}</span></button>
        <button className={page === 'people' ? 'active' : ''} onClick={() => setPage('people')}><UsersRound size={18} /> Personen <span className="nav-count">{people.length}</span></button>
        <button className={page === 'research' ? 'active' : ''} onClick={() => setPage('research')}><ListTodo size={18} /> Forschung <span className="nav-count">{researchTasks.filter(task => task.status !== 'answered').length}</span></button>
        <button className={page === 'register' ? 'active' : ''} onClick={() => setPage('register')}><BookOpenText size={18} /> Register & Aufgaben</button>
      </nav>
      <div className="sidebar-spacer" />
      <div className="sidebar-helper"><span className="overline">ARBEITSWEISE</span><strong>Aus Papier wird Quelle.</strong><p>Original erfassen, Herkunft beschreiben, Seite für Seite lesen und sorgfältig prüfen.</p></div>
      <nav className="bottom-nav"><button className={page === 'settings' ? 'active' : ''} onClick={() => setPage('settings')}><Settings2 size={18} /> Archiv & Export</button></nav>
    </aside>
    <main className="main">
      <header className="topbar"><div className="mobile-brand"><Archive size={19} /> aktenwerk.</div><div className="breadcrumb">FAMILIENARCHIV <span>/</span> {page === 'overview' ? 'Übersicht' : page === 'archive' ? 'Dokumente' : page === 'detail' ? selected?.code : page === 'people' ? 'Personen' : page === 'research' ? 'Forschung' : page === 'register' ? 'Register & Aufgaben' : 'Archiv & Export'}</div><div className="topbar-actions"><button className="top-search" onClick={() => { setPage('archive'); setTimeout(() => document.getElementById('archive-search')?.focus(), 50) }}><Search size={18} /><span>Suche</span></button><button className="top-add" disabled={!davStatus.connected} onClick={() => setShowImport(true)}><Plus size={17} /> Erfassen</button></div></header>
      {!ready ? <div className="loading"><LoaderCircle className="spin" /> Archiv wird geöffnet …</div>
        : !davStatus.connected ? <div className="content setup-page"><h1>Archiv nicht erreichbar.</h1><p>{archiveError || 'Bitte die Archiv-API prüfen und die Seite neu laden.'}</p><button className="primary-btn" onClick={() => window.location.reload()}>Erneut versuchen</button></div>
        : page === 'overview' ? <div className="content overview-page">
          <div className="hero"><div><span className="overline accent">DEIN DIGITALER ARCHIVRAUM</span><h1>Bewahren, was bleibt.</h1><p>Dokumente erfassen, Zusammenhänge festhalten und Handschriften Seite für Seite lesbar machen.</p><div className="hero-actions"><button className="primary-btn" onClick={() => setShowImport(true)}><Plus size={18} /> Dokument erfassen</button><button className="secondary-btn" onClick={() => setPage('archive')}>Archiv öffnen <ArrowRight size={17} /></button></div></div><div className="hero-seal" aria-hidden="true"><span>A</span><small>DOKUMENTE · ERINNERUNGEN</small></div></div>
          <div className="metric-strip"><div><span>DOKUMENTE</span><strong>{counts.total}</strong></div><div><span>SEITEN</span><strong>{counts.pages}</strong></div><div><span>TRANSKRIBIERT</span><strong>{counts.transcribed}</strong></div><div><span>NOCH ZU PRÜFEN</span><strong>{counts.open}</strong></div></div>
          <div className="dashboard-grid"><section className="panel"><div className="panel-head"><div><span className="overline">WEITERARBEITEN</span><h2>Zuletzt bearbeitet</h2></div><button className="text-link" onClick={() => setPage('archive')}>Alle ansehen <ArrowRight size={16} /></button></div>{docs.length ? docs.slice(0, 5).map(doc => <button className="recent-item" key={doc.id} onClick={() => openDoc(doc)}><span className="doc-icon"><DocumentIcon doc={doc} /></span><span className="recent-copy"><strong>{doc.title}</strong><small>{doc.code} · {doc.dateStatus === 'unknown' ? 'Jahr unbekannt' : doc.year || 'ohne Jahr'} · {doc.assets.length} {doc.assets.length === 1 ? 'Seite' : 'Seiten'}</small></span><span className={`status-pill ${doc.stage}`}>{STAGES[stageIndex(doc.stage)].label}</span><ArrowRight size={17} /></button>) : <div className="empty-recent"><FilePlus2 size={30} /><strong>Das Archiv ist bereit.</strong><p>Beginne mit einem Foto, Scan oder PDF.</p><button className="secondary-btn" onClick={() => setShowImport(true)}>Erstes Dokument erfassen</button></div>}</section><section className="panel workflow-panel"><span className="overline">DEIN ABLAUF</span><h2>Von der Aufnahme zur Quelle</h2><div className="workflow-steps"><div><span>01</span><div><strong>Erfassen</strong><p>Scannen, fotografieren oder Dateien hochladen.</p></div></div><div><span>02</span><div><strong>Einordnen</strong><p>Signatur, Datum, Personen und Herkunft dokumentieren.</p></div></div><div><span>03</span><div><strong>Entziffern</strong><p>Kurrent am Original vergrößern und abschreiben.</p></div></div><div><span>04</span><div><strong>Prüfen & sichern</strong><p>Lesungen prüfen und das Archiv exportieren.</p></div></div></div></section></div><div className="overview-people"><div><span className="overline accent">PERSONEN & VERBINDUNGEN</span><h2>{people.length} Steckbriefe im Archiv</h2><p>Gleiche Namen bleiben getrennt. Du kannst Familienbeziehungen belegen oder Personen vorerst im Zeitstrahl einordnen.</p></div><div><button className="secondary-btn" onClick={() => setPage('people')}><UsersRound size={17} /> Personen & Stammbaum</button><button className="text-link" onClick={() => setPage('register')}>Register & Aufgaben <ArrowRight size={16} /></button></div></div>
        </div>
          : page === 'people' ? <PeoplePage people={people} relations={relations} docs={docs} createPerson={createPerson} changePerson={changePerson} deletePerson={deletePerson} addRelation={addRelation} deleteRelation={deleteRelation} linkDocument={linkDocument} openDocument={openDoc} announce={announce} saveState={saveState} />
          : page === 'research' ? <ResearchPage tasks={researchTasks} people={people} docs={docs} createTask={createResearchTask} saveTask={saveResearchTask} deleteTask={deleteResearchTask} openDocument={openDoc} announce={announce} />
          : page === 'archive' ? <div className="content archive-page"><div className="page-heading"><div><span className="overline accent">SAMMLUNG</span><h1>Dokumente</h1><p>Suche in Signaturen, Metadaten und Abschriften.</p></div><button className="primary-btn" onClick={() => setShowImport(true)}><Plus size={18} /> Dokument erfassen</button></div><div className="archive-controls"><div className="search-field"><Search size={19} /><input id="archive-search" aria-label="Archiv durchsuchen" placeholder="Titel, Signatur, Person, Ort oder Text" value={query} onChange={e => setQuery(e.target.value)} />{query && <button onClick={() => setQuery('')} aria-label="Suche leeren"><X size={16} /></button>}</div><div className="filters"><Filter size={17} /><select value={filter} aria-label="Status filtern" onChange={e => setFilter(e.target.value)}><option value="all">Alle Status</option>{STAGES.map(item => <option value={item.value} key={item.value}>{item.label}</option>)}</select><select value={kindFilter} aria-label="Typ filtern" onChange={e => setKindFilter(e.target.value)}><option value="all">Alle Typen</option>{kinds.map(kind => <option key={kind}>{kind}</option>)}</select></div></div><div className="result-line"><strong>{filtered.length} {filtered.length === 1 ? 'Dokument' : 'Dokumente'}</strong><span>Zuletzt bearbeitet zuerst</span></div>{filtered.length ? <div className="document-list">{filtered.map(doc => <button className="document-row" key={doc.id} onClick={() => openDoc(doc)}><span className="doc-icon"><DocumentIcon doc={doc} /></span><span className="document-main"><strong>{doc.title}</strong><small>{doc.code} · {doc.kind} · {doc.assets.length} {doc.assets.length === 1 ? 'Seite' : 'Seiten'}</small></span><span className="row-meta">{doc.dateStatus === 'unknown' ? 'Jahr unbekannt' : doc.year || 'Jahr offen'}</span><span className="row-meta place">{doc.place || 'Ort offen'}</span><span className={`status-pill ${doc.stage}`}>{STAGES[stageIndex(doc.stage)].label}</span><ArrowRight size={18} className="row-arrow" /></button>)}</div> : <div className="empty-list"><Archive size={34} /><h2>{docs.length ? 'Keine Treffer' : 'Noch keine Dokumente'}</h2><p>{docs.length ? 'Ändere Suche oder Filter.' : 'Erfasse dein erstes Dokument, um das Archiv aufzubauen.'}</p>{!docs.length && <button className="primary-btn" onClick={() => setShowImport(true)}><Plus size={17} /> Jetzt beginnen</button>}</div>}</div>
              : page === 'register' ? <RegisterPage docs={docs} openDoc={openDoc} />
              : page === 'detail' && selected ? <DetailView kinds={kinds} people={people} doc={selected} activeAsset={activeAsset} setActiveAsset={setActiveAsset} detailTab={detailTab} setDetailTab={setDetailTab} onBack={() => setPage('archive')} onDelete={() => handleDelete(selected)} onAddPages={handleAddPages} addPagesInput={addPagesInput} onMove={moveAsset} onRemoveAsset={removeAsset} onHtr={handleHtr} htrBusy={htrBusy} htrProgress={htrProgress} htrConnected={htrConnection.connected} saveState={saveState} onSettings={() => setPage('settings')} mutate={mutate} mutateAsset={mutateAsset} peopleInput={peopleInput} setPeopleInput={setPeopleInput} tagsInput={tagsInput} setTagsInput={setTagsInput} />
              : <div className="content settings-page"><div className="page-heading"><div><span className="overline accent">ARCHIV VERWALTEN</span><h1>Archiv & Export</h1><p>Signaturen anpassen, vollständige Backups erstellen und Daten wieder einlesen.</p></div></div><div className="settings-grid"><section className="settings-card htr-card"><div className="card-heading"><span className="card-icon"><ScanText size={20} /></span><div><span className="overline">HANDSCHRIFT</span><h2>Kurrent & Sütterlin lesen</h2></div></div><p>Transkribus bietet spezialisierte Modelle für historische deutsche Handschriften. Erkennung ist optional; Qualität hängt von Schrift, Scan und Modell ab. Der Entwurf bleibt getrennt von deiner Abschrift.</p><div className="field"><label htmlFor="htr-model">Erkennungsmodell</label><select id="htr-model" value={htrModel} onChange={e => setHtrModel(Number(e.target.value))}><option value={36508}>German Kurrent and Sütterlin</option><option value={265149}>German Genius Super Model</option></select></div>{htrConnection.connected ? <div className="dav-connected"><strong>Verbunden als {htrConnection.username}</strong><button className="secondary-btn" onClick={disconnectHtr}>Verbindung trennen</button></div> : <div className="htr-login"><div className="field-row"><div className="field"><label htmlFor="htr-user">Transkribus-Benutzername</label><input id="htr-user" autoComplete="username" value={htrCredentials.username} onChange={e => setHtrCredentials({ ...htrCredentials, username: e.target.value })} /></div><div className="field"><label htmlFor="htr-password">Passwort</label><input id="htr-password" type="password" autoComplete="off" value={htrCredentials.password} onChange={e => setHtrCredentials({ ...htrCredentials, password: e.target.value })} /></div></div><button className="secondary-btn" disabled={busy || !htrCredentials.username || !htrCredentials.password} onClick={connectHtr}>Transkribus verbinden</button></div>}<small>Für die Transkribus-API ist ein passender Tarif erforderlich. {davStatus.mode === 'cloud' ? 'Die Transkribus-Sitzung liegt verschlüsselt in einem sicheren, zeitlich begrenzten Browser-Cookie; das Passwort wird nicht im Archiv gespeichert.' : 'Zugangsdaten werden nicht im Archiv oder Browser gespeichert; die Server-Sitzung endet beim Neustart.'}</small></section><section className="settings-card storage-card"><div className="card-heading"><span className="card-icon"><FolderOpen size={20} /></span><div><span className="overline">SPEICHERORT</span><h2>{davStatus.mode === 'webdav' ? 'WebDAV-Archiv' : davStatus.mode === 'cloud' ? 'Cloud-Archiv' : 'Serverarchiv'}</h2></div></div><p>Originale, Abschriften, Steckbriefe und Forschungsfragen werden {davStatus.mode === 'webdav' ? 'im verbundenen WebDAV-Ordner' : davStatus.mode === 'cloud' ? (davStatus.provider === 'WebDAV' ? 'im konfigurierten WebDAV-Ordner' : 'im Cloudflare-R2-Bucket') : 'auf diesem App-Server'} gespeichert. Im Browser entsteht kein neues dauerhaftes Archiv.</p>{davStatus.mode === 'webdav' ? <div className="dav-connected"><strong>{davStatus.folder}</strong><span>{davStatus.username} · {davStatus.url}</span><div className="settings-actions"><button className="secondary-btn" onClick={useRemoteArchive}>Archiv neu laden</button><button className="secondary-btn" onClick={disconnectDav}>WebDAV trennen</button></div></div> : <><div className="dav-connected"><strong>{davStatus.mode === 'cloud' ? 'Cloud-Archiv aktiv' : 'Serverarchiv aktiv'}</strong><span>{davStatus.mode === 'cloud' ? `Speicherort: ${davStatus.provider === 'WebDAV' ? 'WebDAV' : 'Cloudflare R2'}` : 'Speicherordner: .aktenwerk-data auf dem App-Server'}</span><button className="secondary-btn" onClick={useRemoteArchive}>Archiv neu laden</button></div>{davStatus.mode !== 'cloud' && <div className="htr-login"><h3>Optional mit WebDAV verbinden</h3><p>Beim Verbinden wird der Serverbestand samt Originalen, Personen und Forschungsfragen übertragen und geprüft. Erst nach einem erfolgreichen WebDAV-Backup wird der Serverbestand entfernt.</p><div className="field"><label htmlFor="dav-url">WebDAV-Datei-URL</label><input id="dav-url" value={davForm.url} onChange={e => setDavForm({ ...davForm, url: e.target.value })} placeholder="https://cloud.example/remote.php/dav/files/benutzer/" /></div><div className="field-row"><div className="field"><label htmlFor="dav-folder">Archivordner</label><input id="dav-folder" value={davForm.folder} onChange={e => setDavForm({ ...davForm, folder: e.target.value })} /></div><div className="field"><label htmlFor="dav-user">Benutzername</label><input id="dav-user" autoComplete="username" value={davForm.username} onChange={e => setDavForm({ ...davForm, username: e.target.value })} /></div></div><div className="field"><label htmlFor="dav-password">App-Passwort</label><input id="dav-password" type="password" autoComplete="off" value={davForm.password} onChange={e => setDavForm({ ...davForm, password: e.target.value })} /></div><button className="primary-btn" disabled={busy || !davForm.url || !davForm.username || !davForm.password} onClick={connectDav}>{busy ? <LoaderCircle className="spin" size={17} /> : <UploadCloud size={17} />} {busy ? 'Übertrage …' : 'Mit WebDAV verbinden'}</button></div>}</>}{legacy && <div className="migration-note"><strong>Alter Browserbestand wartet auf Übertragung</strong><p>Er bleibt erhalten, bis alle Daten geprüft und ein Backup erstellt sind.</p><button className="secondary-btn" disabled={busy} onClick={async () => { setBusy(true); try { await transferLegacy(legacy, davStatus.mode); await loadRemote() } catch (e) { announce((e as Error).message) } finally { setBusy(false) } }}>Jetzt übertragen</button></div>}{legacyError && <div className="migration-note error">Alter Browserbestand konnte nicht gelesen werden: {legacyError}. Er bleibt erhalten.</div>}</section><section className="settings-card id-card"><div className="card-heading"><span className="card-icon"><GripVertical size={20} /></span><div><span className="overline">ORDNUNG</span><h2>Signaturformat</h2></div></div><p>Ändere, wie die fortlaufenden IDs angezeigt werden. Das Jahr ist kein Teil der Signatur und kann unbekannt bleiben. Interne Dokument-IDs bleiben erhalten; bestehende Signaturen werden entsprechend aktualisiert.</p><div className="id-example"><span>VORSCHAU</span><strong>{formatCode(Math.max(1, Number(formatDraft.nextNumber) || 1), formatDraft)}</strong></div><div className="format-fields"><div className="field"><label htmlFor="format-prefix">Kürzel</label><input id="format-prefix" maxLength={12} value={formatDraft.prefix} onChange={e => setFormatDraft({ ...formatDraft, prefix: e.target.value })} placeholder="AF" /></div><div className="field"><label htmlFor="format-separator">Trennzeichen</label><select id="format-separator" value={formatDraft.separator} onChange={e => setFormatDraft({ ...formatDraft, separator: e.target.value })}><option value="-">Bindestrich (-)</option><option value="/">Schrägstrich (/)</option><option value="_">Unterstrich (_)</option><option value="">Keines</option></select></div><div className="field"><label htmlFor="format-padding">Ziffern</label><input id="format-padding" type="number" min="2" max="9" value={formatDraft.padding} onChange={e => setFormatDraft({ ...formatDraft, padding: Number(e.target.value) })} /></div><div className="field"><label htmlFor="format-next">Nächste Nummer</label><input id="format-next" type="number" min="1" value={formatDraft.nextNumber} onChange={e => setFormatDraft({ ...formatDraft, nextNumber: Number(e.target.value) })} /></div></div><button className="primary-btn" disabled={busy} onClick={handleSaveFormat}><Check size={17} /> Format speichern</button></section><section className="settings-card backup-card"><div className="card-heading"><span className="card-icon"><Archive size={20} /></span><div><span className="overline">DATENSICHERUNG</span><h2>Alles mitnehmen</h2></div></div><p>Das ZIP-Backup enthält Originaldateien, Metadaten, Steckbriefe, Beziehungen, Forschungsfragen, Abschriften, HTR-Entwürfe, CSV-Tabellen und Prüfsummen. Eine zusätzliche ZIP-Datei kann unter backups/ im aktiven Archiv angelegt werden.</p><div className="settings-stat"><span>{docs.length} Dokumente</span><span>{counts.pages} Dateien</span><span>{counts.transcribed} Seiten mit Text</span></div><div className="settings-actions"><button className="primary-btn" disabled={busy} onClick={handleExport}>{busy ? <LoaderCircle className="spin" size={17} /> : <Download size={17} />} Vollbackup als ZIP</button><button className="secondary-btn" disabled={busy} onClick={handleWebDavBackup}><UploadCloud size={17} /> {davStatus.mode === 'webdav' ? 'Vollbackup nach WebDAV' : davStatus.mode === 'cloud' ? `Vollbackup nach ${davStatus.provider === 'WebDAV' ? 'WebDAV' : 'R2'}` : 'Vollbackup auf Server'}</button><button className="secondary-btn" disabled={busy} onClick={() => backupInput.current?.click()}><UploadCloud size={17} /> Backup importieren</button><button className="secondary-btn" onClick={() => exportCatalog(docs)}><FileText size={17} /> Katalog als CSV</button></div>{busy && progress > 0 && <div className="progress-track"><span style={{ width: `${progress}%` }} /></div>}<input ref={backupInput} type="file" accept=".zip,application/zip" hidden onChange={e => handleInspectBackup(e.target.files?.[0])} /></section><section className="settings-card type-card"><div className="card-heading"><span className="card-icon"><FileText size={20} /></span><div><span className="overline">KATALOG</span><h2>Dokumenttypen</h2></div></div><p>Ergänze eigene Kategorien und passe vorhandene Bezeichnungen an. Beim Umbenennen werden zugehörige Dokumente aktualisiert.</p><div className="type-list">{kinds.map(kind => <div className="type-row" key={kind}>{editingKind === kind ? <><input aria-label={`${kind} umbenennen`} value={editingKindValue} onChange={e => setEditingKindValue(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') renameKind(); if (e.key === 'Escape') setEditingKind(null) }} /><button onClick={renameKind} aria-label="Umbenennung speichern"><Check size={17} /></button><button onClick={() => setEditingKind(null)} aria-label="Umbenennung abbrechen"><X size={17} /></button></> : <><span>{kind}</span><small>{docs.filter(doc => doc.kind === kind).length} Dokumente</small><button onClick={() => { setEditingKind(kind); setEditingKindValue(kind) }} aria-label={`${kind} bearbeiten`}>Bearbeiten</button><button onClick={() => removeKind(kind)} aria-label={`${kind} entfernen`}><Trash2 size={16} /></button></>}</div>)}</div><div className="type-add"><input aria-label="Neuer Dokumenttyp" placeholder="Neuer Dokumenttyp" value={newKind} onChange={e => setNewKind(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addKind() }} /><button className="secondary-btn" onClick={addKind}><Plus size={16} /> Hinzufügen</button></div></section></div><div className="settings-foot"><CircleHelp size={19} /><div><strong>Wo liegen meine Daten?</strong><p>{davStatus.mode === 'webdav' ? 'Dauerhaft im verbundenen WebDAV-Ordner.' : davStatus.mode === 'cloud' ? (davStatus.provider === 'WebDAV' ? 'Dauerhaft im für Cloudflare konfigurierten WebDAV-Ordner.' : 'Dauerhaft im gebundenen Cloudflare-R2-Bucket.') : 'Dauerhaft auf diesem App-Server im Ordner .aktenwerk-data.'} Geöffnete Daten liegen vorübergehend im Arbeitsspeicher. Sichere ein ZIP zusätzlich an einem zweiten Ort.</p></div></div></div>}
    </main>
    {davStatus.connected && showImport && <ImportModal kinds={kinds} busy={busy} onClose={() => setShowImport(false)} onCreate={handleCreate} />}
    {pendingBackup && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setPendingBackup(null) }}><div className="restore-modal" role="dialog" aria-modal="true" aria-labelledby="restore-title"><div className="modal-head"><div><span className="overline accent">BACKUP PRÜFEN</span><h2 id="restore-title">Archiv importieren</h2></div><button className="icon-btn" onClick={() => setPendingBackup(null)} aria-label="Schließen"><X size={20} /></button></div><div className="modal-body"><div className="restore-summary"><div><strong>{pendingBackup.documents.length}</strong><span>Dokumente</span></div><div><strong>{pendingBackup.documents.reduce((n, d) => n + d.assets.length, 0)}</strong><span>Dateien</span></div><div><strong>{fileSize(pendingBackup.size)}</strong><span>Backupgröße</span></div></div><p>{pendingBackup.people.length} Steckbriefe, {pendingBackup.relations.length} Beziehungen und {pendingBackup.researchTasks.length} Forschungsfragen enthalten.</p><p>Backup vom {formatDate(pendingBackup.exportedAt)}. Vorhandene Dokumente mit derselben internen ID werden aktualisiert. Andere Einträge bleiben erhalten. Bei Nummernkonflikten erhält ein importiertes Dokument eine freie Nummer.</p><p>Die Originaldateien wurden anhand ihrer Prüfsummen geprüft, sofern das Backup solche enthält.</p></div><div className="modal-footer"><button className="plain-btn" onClick={() => setPendingBackup(null)}>Abbrechen</button><button className="primary-btn" disabled={busy} onClick={handleApplyBackup}>{busy ? <LoaderCircle className="spin" size={17} /> : <UploadCloud size={17} />} Import starten</button></div></div></div>}
    {toast && <div className="toast" role="status"><Info size={17} />{toast}<button onClick={() => setToast('')} aria-label="Hinweis schließen"><X size={15} /></button></div>}
    <div className="mobile-nav"><button className={page === 'overview' ? 'active' : ''} onClick={() => setPage('overview')}><LayoutDashboard size={20} />Übersicht</button><button className={page === 'archive' || page === 'detail' ? 'active' : ''} onClick={() => setPage('archive')}><FolderOpen size={20} />Dokumente</button><button className="mobile-add" disabled={!davStatus.connected} onClick={() => setShowImport(true)} aria-label="Erfassen"><Plus size={22} /></button><button className={page === 'people' ? 'active' : ''} onClick={() => setPage('people')}><UsersRound size={20} />Personen</button><button className={page === 'research' ? 'active' : ''} onClick={() => setPage('research')}><ListTodo size={20} />Forschung</button><button className={page === 'settings' ? 'active' : ''} onClick={() => setPage('settings')}><Settings2 size={20} />Mehr</button></div>
  </div>
}

function RegisterPage({ docs, openDoc }: { docs: ArchiveDocument[]; openDoc: (doc: ArchiveDocument) => void }) {
  const [tab, setTab] = useState<'tasks' | 'people' | 'places' | 'timeline'>('tasks')
  const people = Array.from(new Set(docs.flatMap(doc => doc.people))).sort((a, b) => a.localeCompare(b, 'de'))
  const places = Array.from(new Set(docs.map(doc => doc.place).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'de'))
  const dated = docs.filter(doc => doc.dateStatus !== 'unknown' && (doc.year || doc.dateLabel)).sort((a, b) => (a.year || a.dateLabel).localeCompare(b.year || b.dateLabel))
  const tasks = docs.filter(doc => doc.stage !== 'verified' || doc.assets.some(asset => asset.ocrText && !asset.transcript))
  const entries = tab === 'people' ? people.map(value => ({ value, items: docs.filter(doc => doc.people.includes(value)) })) : tab === 'places' ? places.map(value => ({ value, items: docs.filter(doc => doc.place === value) })) : []
  return <div className="content register-page"><div className="page-heading"><div><span className="overline accent">QUELLEN ERSCHLIESSEN</span><h1>Register & Aufgaben</h1><p>Offene Arbeit finden und Personen, Orte sowie Datierungen im Bestand erkunden.</p></div></div><div className="register-tabs">{([['tasks','Arbeitsliste'],['people','Personen'],['places','Orte'],['timeline','Zeitleiste']] as const).map(([key,label]) => <button key={key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{label}</button>)}</div>{tab === 'tasks' ? <div className="register-list">{tasks.length ? tasks.map(doc => <button key={doc.id} className="register-entry" onClick={() => openDoc(doc)}><span><strong>{doc.title}</strong><small>{doc.code} · {STAGES[stageIndex(doc.stage)].label} · {doc.assets.filter(asset => !asset.transcript).length} Seiten ohne Abschrift</small></span><ArrowRight size={17} /></button>) : <div className="empty-list"><CheckCircle2 size={30} /><h2>Keine offenen Aufgaben</h2></div>}</div> : tab === 'timeline' ? <div className="register-list">{dated.length ? dated.map(doc => <button key={doc.id} className="register-entry" onClick={() => openDoc(doc)}><em>{doc.dateStatus === 'approx' ? 'ca. ' : ''}{doc.year || doc.dateLabel}</em><span><strong>{doc.title}</strong><small>{doc.code} · {doc.place || 'Ort offen'}</small></span><ArrowRight size={17} /></button>) : <div className="empty-list"><CalendarDays size={30} /><h2>Noch keine Datierungen</h2></div>}</div> : <div className="register-list">{entries.length ? entries.map(entry => <div className="register-group" key={entry.value}><h2>{entry.value} <small>{entry.items.length}</small></h2>{entry.items.map(doc => <button key={doc.id} className="register-entry" onClick={() => openDoc(doc)}><span><strong>{doc.title}</strong><small>{doc.code} · {doc.year || 'Jahr unbekannt'}</small></span><ArrowRight size={17} /></button>)}</div>) : <div className="empty-list"><BookOpenText size={30} /><h2>Noch keine Einträge</h2><p>Trage {tab === 'people' ? 'Personen' : 'Orte'} in den Metadaten deiner Dokumente ein.</p></div>}</div>}</div>
}

type DetailViewProps = {
  kinds: string[]
  people: Person[]
  doc: ArchiveDocument
  activeAsset: number
  setActiveAsset: (index: number) => void
  detailTab: DetailTab
  setDetailTab: (tab: DetailTab) => void
  onBack: () => void
  onDelete: () => void
  onAddPages: (files: FileList | null) => void
  addPagesInput: React.RefObject<HTMLInputElement | null>
  onMove: (direction: -1 | 1) => void
  onRemoveAsset: () => void
  onHtr: () => void
  htrBusy: boolean
  htrProgress: string
  htrConnected: boolean
  saveState: 'saved' | 'saving' | 'error'
  onSettings: () => void
  mutate: (id: string, patch: Partial<ArchiveDocument>) => void
  mutateAsset: (doc: ArchiveDocument, assetId: string, patch: Partial<Asset>) => void
  peopleInput: string
  setPeopleInput: (value: string) => void
  tagsInput: string
  setTagsInput: (value: string) => void
}
function DetailView({
  kinds, people, doc, activeAsset, setActiveAsset, detailTab, setDetailTab, onBack, onDelete,
  onAddPages, addPagesInput, onMove, onRemoveAsset, onHtr, htrBusy, htrProgress, htrConnected, saveState, onSettings,
  mutate, mutateAsset, peopleInput, setPeopleInput, tagsInput, setTagsInput,
}: DetailViewProps) {
  const asset = doc.assets[activeAsset]
  return <div className="content detail-page">
    <button className="back-link" onClick={onBack}><ArrowLeft size={17} /> Dokumente</button>
    <div className="detail-heading">
      <div>
        <span className="overline accent">{doc.code} · {doc.kind}</span>
        <h1>{doc.title}</h1>
        <div className="detail-sub">
          <span><CalendarDays size={15} />{doc.dateStatus === 'unknown' ? 'Datum unbekannt' : doc.dateLabel || doc.year || 'Datum offen'}</span>
          <span><MapPin size={15} />{doc.place || 'Ort offen'}</span>
          <span><FileImage size={15} />{doc.assets.length} {doc.assets.length === 1 ? 'Datei' : 'Dateien'}</span>
        </div>
      </div>
      <div className="detail-actions">
        <button className="secondary-btn" onClick={() => exportText(doc)}><ArrowDownToLine size={17} /> <span>Abschrift</span></button>
        <button className="icon-btn danger-quiet" onClick={onDelete} aria-label="Dokument löschen" title="Dokument löschen"><Trash2 size={18} /></button>
      </div>
    </div>
    <div className="stage-bar">{STAGES.map((item, index) => <button key={item.value} className={`stage-step ${stageIndex(doc.stage) >= index ? 'done' : ''} ${doc.stage === item.value ? 'current' : ''}`} onClick={() => mutate(doc.id, { stage: item.value })}><span>{stageIndex(doc.stage) > index ? <Check size={14} /> : String(index + 1).padStart(2, '0')}</span>{item.label}</button>)}</div>
    <div className="detail-grid">
      <div className="preview-column" id="document-original">
        <AssetPreview doc={doc} active={activeAsset} setActive={setActiveAsset} onMove={onMove} onDelete={onRemoveAsset} />
        <input ref={addPagesInput} hidden type="file" accept={ACCEPT} multiple onChange={e => onAddPages(e.target.files)} />
        <button className="add-pages" onClick={() => addPagesInput.current?.click()}><ImagePlus size={18} /> Weitere Seiten hinzufügen</button>
        <button className="jump-transcript" onClick={() => document.getElementById('document-editor')?.scrollIntoView({ behavior: 'smooth' })}>Zur Abschrift <ArrowRight size={16} /></button>
      </div>
      <section className="editor-panel" id="document-editor">
        <div className="editor-tabs">
          <button className={detailTab === 'transcript' ? 'active' : ''} onClick={() => setDetailTab('transcript')}>Abschrift</button>
          <button className={detailTab === 'metadata' ? 'active' : ''} onClick={() => setDetailTab('metadata')}>Metadaten</button>
        </div>
        {detailTab === 'transcript' ? <div className="editor-body">
          <div className="editor-intro"><span className="overline">SEITE {doc.assets.length ? activeAsset + 1 : 0}</span><h2>Handschrift entziffern</h2><p>Schreibe den Text am Original ab. Unsichere Wörter kannst du mit eckigen Klammern kennzeichnen, etwa [Müller?].</p></div>
          {asset ? <>
            <div className="field"><label htmlFor="page-transcript">Transkript dieser Seite <span>{countWords(asset.transcript)} Wörter</span></label><textarea id="page-transcript" className="transcript-area" rows={14} value={asset.transcript} onChange={e => mutateAsset(doc, asset.id, { transcript: e.target.value })} placeholder="Beginne hier mit der Abschrift dieser Seite …" /></div>
            <div className="field"><label htmlFor="page-notes">Lesenotizen & Unsicherheiten</label><textarea id="page-notes" rows={3} value={asset.notes} onChange={e => mutateAsset(doc, asset.id, { notes: e.target.value })} placeholder="Unklare Namen, alternative Lesarten, beschädigte Stellen …" /></div>
            <details className="ocr-details"><summary><ScanText size={17} /> Kurrent & Sütterlin erkennen <ChevronRight size={16} /></summary><div className="ocr-inside"><p>Transkribus liest Handschrift mit spezialisierten HTR-Modellen. Das Ergebnis ist ein Entwurf und muss am Original geprüft werden. Erst nach dem Start wird dieses Bild an Transkribus gesendet; dafür können dort Credits anfallen.</p>{htrConnected ? <button className="secondary-btn" disabled={htrBusy || !['image/jpeg', 'image/png'].includes(asset.type)} onClick={onHtr}>{htrBusy ? <LoaderCircle className="spin" size={17} /> : <ScanText size={17} />}{htrBusy ? htrProgress : 'Diese Seite mit HTR lesen'}</button> : <button className="secondary-btn" onClick={onSettings}>Transkribus in den Einstellungen verbinden <ArrowRight size={15} /></button>}{!['image/jpeg', 'image/png'].includes(asset.type) && <small>HTR benötigt hier ein JPEG- oder PNG-Bild.</small>}<div className="field"><label htmlFor="ocr-raw">HTR-Entwurf</label><textarea id="ocr-raw" rows={5} value={asset.ocrText} onChange={e => mutateAsset(doc, asset.id, { ocrText: e.target.value })} placeholder="Erkannter Text erscheint hier und bleibt von der geprüften Abschrift getrennt." /></div>{asset.ocrText && <button className="text-link" onClick={() => { if (!asset.transcript || window.confirm('Vorhandene Abschrift durch den HTR-Entwurf ersetzen?')) mutateAsset(doc, asset.id, { transcript: asset.ocrText }) }}>In Abschrift übernehmen <ArrowRight size={15} /></button>}</div></details>
          </> : <div className="editor-empty"><BookOpenText size={27} /><strong>Füge zuerst eine Seite hinzu.</strong><p>Dann kannst du direkt neben dem Original transkribieren.</p></div>}
          <div className={`save-indicator ${saveState}`}><CheckCircle2 size={15} /> {saveState === 'saving' ? 'Änderungen werden gespeichert …' : saveState === 'error' ? 'Speichern fehlgeschlagen – bitte erneut bearbeiten oder Archiv neu laden' : 'Änderungen gesichert'}</div>
        </div> : <div className="editor-body">
          <div className="editor-intro"><span className="overline">QUELLENANGABEN</span><h2>Dokument beschreiben</h2><p>Herkunft und Kontext sind später genauso wichtig wie der gelesene Text.</p></div>
          <div className="field"><label htmlFor="doc-title">Titel</label><input id="doc-title" value={doc.title} onChange={e => mutate(doc.id, { title: e.target.value })} placeholder="z. B. Brief von Anna an Karl" /></div>
          <div className="field"><label htmlFor="doc-date-status">Datierung</label><select id="doc-date-status" value={doc.dateStatus} onChange={e => mutate(doc.id, e.target.value === 'unknown' ? { dateStatus: 'unknown', year: '', dateLabel: '' } : { dateStatus: e.target.value as ArchiveDocument['dateStatus'] })}><option value="known">Bekannt</option><option value="approx">Ungefähr</option><option value="unknown">Unbekannt</option></select></div><div className="field-row"><div className="field"><label htmlFor="doc-kind">Dokumenttyp</label><select id="doc-kind" value={doc.kind} onChange={e => mutate(doc.id, { kind: e.target.value })}>{kinds.map(kind => <option key={kind}>{kind}</option>)}</select></div><div className="field"><label htmlFor="doc-year">Jahr</label><input id="doc-year" inputMode="numeric" disabled={doc.dateStatus === "unknown"} value={doc.year} onChange={e => mutate(doc.id, { year: e.target.value })} placeholder="1924" /></div></div>
          <div className="field"><label htmlFor="doc-date">Datum oder Zeitraum <span>auch ungefähr</span></label><input id="doc-date" disabled={doc.dateStatus === "unknown"} value={doc.dateLabel} onChange={e => mutate(doc.id, { dateLabel: e.target.value })} placeholder="z. B. ca. März 1924 oder 1920–1925" /></div>
          <div className="field"><label htmlFor="doc-place">Ort</label><input id="doc-place" value={doc.place} onChange={e => mutate(doc.id, { place: e.target.value })} placeholder="Ort der Entstehung oder des Geschehens" /></div>
          <div className="field"><label htmlFor="doc-people">Erwähnte Namen als Freitext <span>ohne sichere Zuordnung</span></label><input id="doc-people" value={peopleInput} onChange={e => { setPeopleInput(e.target.value); mutate(doc.id, { people: splitList(e.target.value) }) }} placeholder="Anna Müller, Karl Schmidt" /></div>
          <div className="field"><label htmlFor="doc-person-link">Mit Steckbrief verknüpfen</label><select id="doc-person-link" value="" onChange={e => { if (e.target.value) mutate(doc.id, { personIds: Array.from(new Set([...(doc.personIds || []), e.target.value])) }) }}><option value="">Person auswählen</option>{people.filter(person => !(doc.personIds || []).includes(person.id)).map(person => <option value={person.id} key={person.id}>{person.name} · {person.code}</option>)}</select><div className="linked-people">{(doc.personIds || []).map(id => { const person = people.find(item => item.id === id); return person ? <span key={id}>{person.name} <small>{person.code}</small><button aria-label={`${person.name} entfernen`} onClick={() => mutate(doc.id, { personIds: (doc.personIds || []).filter(item => item !== id) })}><X size={13} /></button></span> : null })}</div></div><div className="field"><label htmlFor="doc-tags">Schlagwörter <span>durch Kommas trennen</span></label><input id="doc-tags" value={tagsInput} onChange={e => { setTagsInput(e.target.value); mutate(doc.id, { tags: splitList(e.target.value) }) }} placeholder="Familie, Reise, Schule" /></div>
          <div className="field-row"><div className="field"><label htmlFor="doc-source">Herkunft / Sammlung</label><input id="doc-source" value={doc.source} onChange={e => mutate(doc.id, { source: e.target.value })} placeholder="Nachlass Großmutter" /></div><div className="field"><label htmlFor="doc-reference">Original-Signatur</label><input id="doc-reference" value={doc.reference} onChange={e => mutate(doc.id, { reference: e.target.value })} placeholder="Karton 2, Mappe 4" /></div></div>
          <div className="field"><label htmlFor="doc-summary">Kurzbeschreibung</label><textarea id="doc-summary" rows={3} value={doc.summary} onChange={e => mutate(doc.id, { summary: e.target.value })} placeholder="Worum geht es?" /></div>
          <div className="field"><label htmlFor="doc-notes">Notizen & offene Fragen</label><textarea id="doc-notes" rows={3} value={doc.notes} onChange={e => mutate(doc.id, { notes: e.target.value })} placeholder="Vermutungen, Quellenhinweise …" /></div>
          <div className={`save-indicator ${saveState}`}><CheckCircle2 size={15} /> {saveState === 'saving' ? 'Änderungen werden gespeichert …' : saveState === 'error' ? 'Speichern fehlgeschlagen – bitte erneut bearbeiten oder Archiv neu laden' : 'Änderungen gesichert'}</div>
        </div>}
      </section>
    </div>
  </div>
}

function ImportModal({ kinds, busy, onClose, onCreate }: { kinds: string[]; busy: boolean; onClose: () => void; onCreate: (files: File[], values: Partial<ArchiveDocument>, mode: ImportMode) => void }) {
  const [files, setFiles] = useState<File[]>([])
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState(kinds[0] || 'Sonstiges')
  const [year, setYear] = useState('')
  const [mode, setMode] = useState<ImportMode>('one')
  const [drag, setDrag] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  function add(list: FileList | null) {
    if (!list) return
    const accepted = Array.from(list).filter(file => ACCEPTED_TYPES.includes(file.type))
    setFiles(old => [...old, ...accepted])
    if (!title && accepted[0]) setTitle(accepted[0].name.replace(/\.[^.]+$/, '').replace(/[_-]/g, ' '))
  }
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key) }, [onClose])
  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}><div className="import-modal" role="dialog" aria-modal="true" aria-labelledby="import-title"><div className="modal-head"><div><span className="overline accent">NEUER EINTRAG</span><h2 id="import-title">Dokument erfassen</h2><p>Scans, Fotos oder PDFs hinzufügen und sofort einordnen.</p></div><button className="icon-btn" onClick={onClose} aria-label="Schließen"><X size={20} /></button></div><div className="modal-body"><div className={`dropzone ${drag ? 'drag' : ''}`} onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)} onDrop={e => { e.preventDefault(); setDrag(false); add(e.dataTransfer.files) }}><UploadCloud size={27} /><strong>Dateien hier ablegen</strong><p>JPEG, PNG, WebP oder PDF</p><div><button className="secondary-btn" onClick={() => input.current?.click()}><ImagePlus size={16} /> Dateien auswählen</button><button className="secondary-btn" onClick={() => camera.current?.click()}><Camera size={16} /> Foto aufnehmen</button></div><input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={e => { add(e.target.files); e.target.value = '' }} /><input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={e => { add(e.target.files); e.target.value = '' }} /></div>{files.length > 0 && <div className="file-selection">{files.map((file, index) => <div key={`${file.name}-${index}`}><FileImage size={16} /><span>{file.name}</span><small>{fileSize(file.size)}</small><button aria-label={`${file.name} entfernen`} onClick={() => setFiles(old => old.filter((_, i) => i !== index))}><X size={15} /></button></div>)}</div>}{files.length > 1 && <div className="mode-switch"><label><input type="radio" name="import-mode" checked={mode === 'one'} onChange={() => setMode('one')} /> Alle Dateien als Seiten eines Dokuments</label><label><input type="radio" name="import-mode" checked={mode === 'separate'} onChange={() => setMode('separate')} /> Jede Datei als eigenes Dokument</label></div>}<div className="field"><label htmlFor="new-title">Titel {mode === 'separate' && files.length > 1 && <span>bei Einzelimport aus Dateinamen</span>}</label><input id="new-title" value={title} disabled={mode === 'separate' && files.length > 1} onChange={e => setTitle(e.target.value)} placeholder="z. B. Brief von Anna an Karl" autoFocus /></div><div className="field-row"><div className="field"><label htmlFor="new-kind">Dokumenttyp</label><select id="new-kind" value={kind} onChange={e => setKind(e.target.value)}>{kinds.map(item => <option key={item}>{item}</option>)}</select></div><div className="field"><label htmlFor="new-year">Jahr <span>optional</span></label><input id="new-year" value={year} onChange={e => setYear(e.target.value)} placeholder="1924" inputMode="numeric" /></div></div></div><div className="modal-footer"><button className="plain-btn" onClick={onClose}>Abbrechen</button><button className="primary-btn" disabled={busy || (!files.length && !title.trim())} onClick={() => onCreate(files, { title, kind, year }, mode)}>{busy ? <LoaderCircle className="spin" size={17} /> : <Plus size={17} />} {mode === 'separate' && files.length > 1 ? `${files.length} Dokumente anlegen` : 'Dokument anlegen'}</button></div></div></div>
}
