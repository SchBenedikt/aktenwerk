import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Archive, ArrowDownToLine, ArrowLeft, ArrowRight, BookOpenText, CalendarDays, Camera,
  BoxSelect, Check, CheckCircle2, ChevronLeft, ChevronRight, CircleHelp, Contrast, Copy, Download,
  FileImage, FileText, FolderKanban, FolderOpen, GripVertical, ImagePlus, Info,
  LayoutDashboard, LoaderCircle, MapPin, Monitor, Moon, Plus, RotateCw, ScanText, Search,
  ListTodo, Settings2, Sun, SwitchCamera, Trash2, UploadCloud, UsersRound, X, ZoomIn, ZoomOut,
} from 'lucide-react'
import type { Annotation, ArchiveDocument, Asset, IdFormat, Stage } from './storage'
import {
  addAssets, createDocument, DEFAULT_FORMAT, DEFAULT_TYPES, deleteDocument, documentDate, documentDateSort, formatCode, formatExactDate, getDocumentTypes, getIdFormat,
  listDocuments, readLegacyArchive, removeLegacyArchive, restoreDocuments, saveDocument, saveDocumentTypes, saveIdFormat,
} from './storage'
import { ACCEPT, prepareFile, prepareFiles } from './files'
import { embeddedJpeg, isRawFile } from './raw'
import { assetDownload, assetPreview } from './preview'
import { applyBackup, buildBackup, downloadFile, exportBackup, exportCatalog, exportOriginalsZip, exportText, inspectBackup } from './backup'
import type { BackupPreview } from './backup'
import { archiveStatus, importWebDav, remoteAddRelation, remoteCreatePerson, remoteCreateProject, remoteCreateResearchTask, remoteDeletePerson, remoteDeleteProject, remoteDeleteRelation, remoteDeleteResearchTask, remoteEnsurePdfCopy, remoteGetRevision, remoteHydrateDocuments, remoteListPeople, remoteListProjects, remoteListResearchTasks, remoteLoadArchive, remoteLoadAsset, remoteSavePerson, remoteSaveProject, remoteSaveResearchTask, saveBackup } from './remote'
import type { ArchiveStatus } from './remote'
import { htrConnect, htrDisconnect, htrJob, htrStart, htrStatus } from './htr'
import type { HtrStatus } from './htr'
import type { LegacyArchive } from './storage'
import type { Person, Relation } from './people'
import WorkspacePage from './WorkspacePage'
import SourceCatalog from './SourceCatalog'
import SourceFields from './SourceFields'
import { createSaveScheduler, type SaveScheduler } from './scheduler'
import type { ResearchTask } from './research'
import type { Project } from './projects'
import { openCandidates } from './projects'
import { blobSha256, newId } from './identity'
import { sourceCitation } from './sources'
import type { ThemeChoice } from './theme'
import { applyTheme, initTheme, readThemeChoice, storeThemeChoice, themeLabel } from './theme'

const PeoplePage = lazy(() => import('./PeoplePage'))
const ResearchPage = lazy(() => import('./ResearchPage'))
const ProjectsPage = lazy(() => import('./ProjectsPage'))

type Page = 'overview' | 'archive' | 'detail' | 'people' | 'register' | 'research' | 'projects' | 'settings'
type DetailTab = 'transcript' | 'metadata'
type ImportMode = 'one' | 'separate'
type PendingSave = { type: 'document'; value: ArchiveDocument } | { type: 'person'; value: Person }
const STAGES: { value: Stage; label: string }[] = [
  { value: 'captured', label: 'Erfasst' },
  { value: 'described', label: 'Beschrieben' },
  { value: 'transcribed', label: 'Transkribiert' },
  { value: 'verified', label: 'Geprüft' },
]
const CAPTURE_WIDTH = 8000
const CAPTURE_HEIGHT = 6000
const MIN_SHARP_PIXELS = 1920 * 1080
const splitList = (value: string) => value.split(',').map(x => x.trim()).filter(Boolean)
const fileSize = (bytes: number) => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
const stageIndex = (stage: Stage) => STAGES.findIndex(item => item.value === stage)
const formatDate = (value: string) => new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(value))
function exactDatePatch(doc: ArchiveDocument, value: string): Partial<ArchiveDocument> {
  if (!value) return { dateISO: '' }
  const patch: Partial<ArchiveDocument> = { dateISO: value, year: value.slice(0, 4) }
  if (doc.dateStatus === 'unknown') patch.dateStatus = 'known'
  if (!doc.dateLabel.trim()) patch.dateLabel = formatExactDate(value)
  return patch
}
const countWords = (value: string) => value.trim() ? value.trim().split(/\s+/).length : 0
const assetHasText = (asset: Asset) => Boolean(asset.transcript.trim())

function AssetPreview({
  doc, active, setActive, onMove, onDelete, onReplaceMissing, onAnnotate,
}: {
  doc: ArchiveDocument; active: number; setActive: (index: number) => void
  onMove: (direction: -1 | 1) => void; onDelete: () => void
  onReplaceMissing: (file: File) => void
  onAnnotate: (assetId: string, annotations: Annotation[]) => void
}) {
  const asset = doc.assets[active]
  const [url, setUrl] = useState('')
  const [downloadUrl, setDownloadUrl] = useState('')
  const [loadFailed, setLoadFailed] = useState(false)
  const [previewAttempt, setPreviewAttempt] = useState(0)
  const replaceInput = useRef<HTMLInputElement>(null)
  const [zoom, setZoom] = useState(1)
  const [rotation, setRotation] = useState(0)
  const [contrast, setContrast] = useState(false)
  useEffect(() => {
    setUrl(''); setDownloadUrl('')
    if (!asset) return
    setLoadFailed(false)
    let alive = true
    let release: (() => void) | undefined
    const download = assetDownload(asset, doc.id)
    assetPreview(asset, doc.id)
      .then(preview => { if (!alive) { preview.revoke(); return } setUrl(preview.url); release = preview.revoke })
      .catch(() => { if (alive) setLoadFailed(true) })
    setDownloadUrl(download.url)
    return () => { alive = false; release?.(); download.revoke() }
  }, [asset?.id, asset?.blob, asset?.remote, asset?.size, doc.id, previewAttempt])
  const [annotating, setAnnotating] = useState(false)
  const [activeAnnotation, setActiveAnnotation] = useState<string | null>(null)
  const [draft, setDraft] = useState<Omit<Annotation, 'id' | 'note' | 'createdAt'> | null>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const dragStart = useRef<{ x: number; y: number } | null>(null)
  const [imageBox, setImageBox] = useState({ left: 0, top: 0, width: 0, height: 0 })
  const annotations = asset?.annotations || []
  const measure = useCallback(() => {
    const frame = frameRef.current, image = imageRef.current
    if (!frame || !image || !image.naturalWidth || !image.naturalHeight) return
    const bounds = frame.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return
    const scale = Math.min(bounds.width / image.naturalWidth, bounds.height / image.naturalHeight)
    const width = image.naturalWidth * scale, height = image.naturalHeight * scale
    setImageBox({ left: (bounds.width - width) / 2, top: (bounds.height - height) / 2, width, height })
  }, [])
  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(frame)
    window.addEventListener('resize', measure)
    return () => { observer.disconnect(); window.removeEventListener('resize', measure) }
  }, [measure, url])
  useEffect(() => { setAnnotating(false); setDraft(null); setActiveAnnotation(null) }, [asset?.id])
  function saveAnnotations(next: Annotation[]) { onAnnotate(asset.id, next) }
  function pointInSelection(event: React.PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect()
    return {
      x: Math.min(1, Math.max(0, (event.clientX - bounds.left) / Math.max(1, bounds.width))),
      y: Math.min(1, Math.max(0, (event.clientY - bounds.top) / Math.max(1, bounds.height))),
    }
  }
  function startSelection(event: React.PointerEvent<HTMLDivElement>) {
    if (!annotating) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const start = pointInSelection(event)
    dragStart.current = start
    setDraft({ x: start.x, y: start.y, width: 0, height: 0 })
  }
  function moveSelection(event: React.PointerEvent<HTMLDivElement>) {
    const start = dragStart.current
    if (!start) return
    const current = pointInSelection(event)
    setDraft({ x: Math.min(start.x, current.x), y: Math.min(start.y, current.y), width: Math.abs(current.x - start.x), height: Math.abs(current.y - start.y) })
  }
  function finishSelection(event: React.PointerEvent<HTMLDivElement>) {
    const start = dragStart.current
    dragStart.current = null
    if (!start) return
    const current = pointInSelection(event)
    const selection = { x: Math.min(start.x, current.x), y: Math.min(start.y, current.y), width: Math.abs(current.x - start.x), height: Math.abs(current.y - start.y) }
    setDraft(null)
    if (selection.width < .015 || selection.height < .015) return
    const annotation: Annotation = { id: newId(), ...selection, note: '', createdAt: new Date().toISOString() }
    saveAnnotations([...annotations, annotation])
    setActiveAnnotation(annotation.id)
    setAnnotating(false)
    window.setTimeout(() => document.getElementById(`annotation-note-${annotation.id}`)?.focus(), 60)
  }
  function updateAnnotation(id: string, note: string) {
    saveAnnotations(annotations.map(item => item.id === id ? { ...item, note } : item))
  }
  function removeAnnotation(id: string) {
    saveAnnotations(annotations.filter(item => item.id !== id))
    if (activeAnnotation === id) setActiveAnnotation(null)
  }
  useEffect(() => { setZoom(1); setRotation(0); setContrast(false) }, [asset?.id])
  return <section className="preview-card">
    <div className="preview-toolbar">
      <div className="preview-title"><span className="overline">ORIGINAL · SEITE {doc.assets.length ? active + 1 : 0} VON {doc.assets.length}</span><strong>{asset?.name || 'Noch keine Datei'}</strong></div>
      {asset && !asset.missing && !loadFailed && <a href={downloadUrl} download={asset.name} className="icon-btn" aria-label="Originaldatei herunterladen" title="Originaldatei herunterladen"><Download size={18} /></a>}
    </div>
    <div className="preview-stage">
      {asset?.missing || loadFailed ? <div className="no-preview"><CircleHelp size={30} /><strong>{asset?.missing ? 'Originaldatei fehlt auf dem Server' : 'Vorschau konnte nicht geladen werden'}</strong><span>{asset?.missing ? 'Metadaten und Abschrift bleiben erhalten. Lade das Original erneut hoch.' : 'Prüfe die Verbindung oder versuche die Vorschau erneut zu laden.'}</span>{loadFailed && <button className="secondary-btn" onClick={() => setPreviewAttempt(value => value + 1)}>Vorschau erneut laden</button>}</div>
        : asset && !url ? <div className="no-preview"><LoaderCircle className="spin" size={28} /><span>Original wird geladen …</span></div> : asset?.type.startsWith('image/') ? <div className="image-frame" ref={frameRef}>
          <div className="image-transform" style={{ transform: `scale(${zoom}) rotate(${rotation}deg)`, filter: contrast ? 'grayscale(1) contrast(1.7)' : undefined }}>
            <img ref={imageRef} src={url} onLoad={measure} onError={() => setLoadFailed(true)} alt={`Scan ${active + 1}: ${asset.name}`} />
            <div className={`annotation-layer ${annotating ? 'marking' : ''}`} style={{ left: imageBox.left, top: imageBox.top, width: imageBox.width, height: imageBox.height }} onPointerDown={startSelection} onPointerMove={moveSelection} onPointerUp={finishSelection}>
              {annotations.map((item, index) => <button type="button" key={item.id} className={`annotation-box ${activeAnnotation === item.id ? 'active' : ''}`} style={{ left: `${item.x * 100}%`, top: `${item.y * 100}%`, width: `${item.width * 100}%`, height: `${item.height * 100}%` }} onPointerDown={event => event.stopPropagation()} onClick={() => setActiveAnnotation(item.id)} aria-label={`Bereich ${index + 1}${item.note ? `: ${item.note}` : ''}`}><span>{index + 1}</span></button>)}
              {draft && <span className="annotation-draft" style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%`, width: `${draft.width * 100}%`, height: `${draft.height * 100}%` }} />}
              {annotating && <span className="annotation-hint">Bereich mit Maus oder Finger aufziehen</span>}
            </div>
          </div>
        </div>
        : asset?.type === 'application/pdf' ? <iframe src={url} title={asset.name} />
          : <div className="no-preview"><FileImage size={32} /><span>Füge ein Foto, einen Scan oder ein PDF hinzu.</span></div>}
    </div>
    {(asset?.missing || loadFailed) && <><input ref={replaceInput} hidden type="file" accept={ACCEPT} onChange={event => { const file = event.target.files?.[0]; if (file) onReplaceMissing(file); event.target.value = '' }} /><button className="add-pages" onClick={() => replaceInput.current?.click()}><UploadCloud size={17} /> Fehlendes Original ersetzen</button></>}
    {asset?.type.startsWith('image/') && <div className="image-tools" aria-label="Bildwerkzeuge">
      <button onClick={() => setZoom(z => Math.max(1, z - .25))} aria-label="Verkleinern"><ZoomOut size={18} /></button>
      <span>{Math.round(zoom * 100)} %</span>
      <button onClick={() => setZoom(z => Math.min(4, z + .25))} aria-label="Vergrößern"><ZoomIn size={18} /></button>
      <div className="tool-divider" />
      <button onClick={() => setRotation(r => (r + 90) % 360)} aria-label="Bild drehen"><RotateCw size={18} /></button>
      <button className={contrast ? 'active' : ''} onClick={() => setContrast(v => !v)} aria-label="Kontrast umschalten"><Contrast size={18} /></button>
      <div className="tool-divider" />
      <button className={annotating ? 'active' : ''} onClick={() => { setAnnotating(value => !value); setDraft(null) }} aria-label="Bereich markieren" title="Bereich im Bild markieren und mit einer Notiz versehen"><BoxSelect size={18} /></button>
    </div>}
    {asset?.type.startsWith('image/') && (annotating || annotations.length > 0) && <div className="annotation-panel">
      <div className="annotation-panel-head"><span className="overline">BEREICHE & NOTIZEN</span><small>{annotations.length ? `${annotations.length} markiert` : 'Bereich markieren'}</small></div>
      {annotations.map((item, index) => <div key={item.id} className={`annotation-entry ${activeAnnotation === item.id ? 'active' : ''}`}>
        <button className="annotation-number" onClick={() => setActiveAnnotation(item.id)} aria-label={`Bereich ${index + 1} hervorheben`}>{index + 1}</button>
        <textarea id={`annotation-note-${item.id}`} rows={2} value={item.note} placeholder="Notiz zu diesem Ausschnitt …" onFocus={() => setActiveAnnotation(item.id)} onChange={event => updateAnnotation(item.id, event.target.value)} />
        <button className="icon-btn danger-quiet" aria-label={`Bereich ${index + 1} löschen`} onClick={() => removeAnnotation(item.id)}><Trash2 size={15} /></button>
      </div>)}
      {!annotations.length && <p className="soft-copy">Noch kein Bereich markiert. Ziehe mit dem Werkzeug „Bereich markieren“ einen Rahmen um die Stelle im Bild.</p>}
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
  const [davStatus, setDavStatus] = useState<ArchiveStatus>({ connected: false, mode: 'local' })
  const [davForm, setDavForm] = useState({ url: '', folder: 'Aktenwerk', username: '', password: '', replace: false })
  const [legacy, setLegacy] = useState<LegacyArchive | null>(null)
  const [legacyError, setLegacyError] = useState('')
  const [people, setPeople] = useState<Person[]>([])
  const peopleRef = useRef<Person[]>([])
  const [relations, setRelations] = useState<Relation[]>([])
  const [researchTasks, setResearchTasks] = useState<ResearchTask[]>([])
  const researchRef = useRef<ResearchTask[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const projectsRef = useRef<Project[]>([])
  const [kinds, setKinds] = useState<string[]>(DEFAULT_TYPES)
  const [newKind, setNewKind] = useState('')
  const [editingKind, setEditingKind] = useState<string | null>(null)
  const [editingKindValue, setEditingKindValue] = useState('')
  const [formatDraft, setFormatDraft] = useState<IdFormat>(DEFAULT_FORMAT)
  const [page, setPageState] = useState<Page>('overview')
  const pageRef = useRef(page)
  pageRef.current = page
  const [selectedResearchId, setSelectedResearchId] = useState<string | null>(null)
  const [projectFocus, setProjectFocus] = useState<{ projectId: string; candidateId?: string } | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [activeAsset, setActiveAsset] = useState(0)
  const [detailTab, setDetailTab] = useState<DetailTab>('transcript')
  const [showImport, setShowImport] = useState(false)
  const [createProgress, setCreateProgress] = useState('')
  const [pendingBackup, setPendingBackup] = useState<BackupPreview | null>(null)
  const [query, setQuery] = useState('')
  const [toast, setToast] = useState('')
  const [archiveError, setArchiveError] = useState('')
  const [archiveLoaded, setArchiveLoaded] = useState(false)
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
  const [theme, setTheme] = useState<ThemeChoice>(() => readThemeChoice())
  const backupInput = useRef<HTMLInputElement>(null)
  const addPagesInput = useRef<HTMLInputElement>(null)
  const toastTimer = useRef(0)
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved')
  const saveStateRef = useRef(saveState)
  const scheduler = useRef<SaveScheduler<PendingSave> | null>(null)
  if (!scheduler.current) scheduler.current = createSaveScheduler<PendingSave>(async item => {
    if (item.type === 'document') await saveDocument(item.value)
    else await remoteSavePerson(item.value)
  }, { delay: 500, onChange: state => { saveStateRef.current = state; setSaveState(state) }, onError: error => announce(`Speichern fehlgeschlagen: ${error.message}`) })
  const remoteRevision = useRef('')
  const refreshInProgress = useRef(false)
  const researchDirtyRef = useRef(false)
  const projectDirtyRef = useRef(false)
  const missingAssetsNotice = useRef('')
  const reportResearchDirty = useCallback((dirty: boolean) => { researchDirtyRef.current = dirty }, [])
  const reportProjectDirty = useCallback((dirty: boolean) => { projectDirtyRef.current = dirty }, [])
  const selected = useMemo(() => docs.find(doc => doc.id === selectedId) || null, [docs, selectedId])
  useEffect(() => { window.scrollTo(0, 0) }, [page])
  useEffect(() => initTheme(), [])
  useEffect(() => () => window.clearTimeout(toastTimer.current), [])
  const currentAsset = selected?.assets[activeAsset]
  const settingsDraftDirty = page === 'settings' && (JSON.stringify(formatDraft) !== JSON.stringify(idFormat) || Boolean(newKind.trim()) || editingKind !== null)

  function setPage(next: Page): boolean {
    if (next !== pageRef.current && pageRef.current === 'research' && researchDirtyRef.current && !window.confirm('Diese Forschungsakte enthält ungespeicherte Änderungen. Änderungen verwerfen?')) return false
    if (next !== pageRef.current && pageRef.current === 'projects' && projectDirtyRef.current && !window.confirm('Dieses Projekt enthält ungespeicherte Änderungen. Änderungen verwerfen?')) return false
    pageRef.current = next
    setPageState(next)
    return true
  }
  async function flushChanges() {
    await scheduler.current!.flush()
    if (scheduler.current!.pending()) throw new Error('Änderungen konnten noch nicht gespeichert werden. Bitte die Verbindung prüfen und erneut speichern.')
  }
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (saveStateRef.current !== 'saved' || researchDirtyRef.current || projectDirtyRef.current) { event.preventDefault(); event.returnValue = '' }
    }
    const flush = () => { if (document.visibilityState === 'hidden') void scheduler.current?.flush() }
    window.addEventListener('beforeunload', guard)
    document.addEventListener('visibilitychange', flush)
    return () => { window.removeEventListener('beforeunload', guard); document.removeEventListener('visibilitychange', flush) }
  }, [])
  function assignDocs(next: ArchiveDocument[]) { docsRef.current = next; setDocs(next) }
  useEffect(() => { saveStateRef.current = saveState }, [saveState])
  function announce(message: string) {
    setToast(message)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 5000)
  }
  function cycleTheme() {
    const next: ThemeChoice = theme === 'auto' ? 'light' : theme === 'light' ? 'dark' : 'auto'
    setTheme(next); storeThemeChoice(next); applyTheme(next)
    announce(next === 'auto' ? 'Darstellung folgt jetzt dem System.' : `Darstellung: ${themeLabel(next)}.`)
  }
  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPage('archive')
        window.setTimeout(() => document.getElementById('archive-search')?.focus(), 60)
      }
    }
    window.addEventListener('keydown', focusSearch)
    return () => window.removeEventListener('keydown', focusSearch)
  }, [])
  async function loadRemote(protectEdits = false) {
    const archive = await remoteLoadArchive()
    if (protectEdits && (saveStateRef.current !== 'saved' || researchDirtyRef.current || projectDirtyRef.current)) return
    setArchiveError(''); setArchiveLoaded(true)
    assignDocs(archive.documents); setIdFormat(archive.idFormat); setFormatDraft(archive.idFormat); setKinds(archive.documentTypes)
    peopleRef.current = archive.people; setPeople(archive.people); setRelations(archive.relations)
    researchRef.current = archive.researchTasks; setResearchTasks(archive.researchTasks)
    projectsRef.current = archive.projects; setProjects(archive.projects)
    remoteRevision.current = archive.revision
    const missing = archive.documents.flatMap(doc => doc.assets.filter(asset => asset.missing).map(asset => `${doc.code}/${asset.id}`))
    const missingKey = missing.join('|')
    if (missingKey && missingKey !== missingAssetsNotice.current) announce(`${missing.length} Originaldatei(en) fehlen auf dem Server. Metadaten und Abschriften bleiben verfügbar; fehlende Dateien bitte beim betroffenen Dokument erneut hochladen.`)
    missingAssetsNotice.current = missingKey
  }
  async function transferLegacy(old: LegacyArchive) {
    await restoreDocuments(old.documents, old.idFormat, old.documentTypes)
    const remoteDocs = await remoteHydrateDocuments(await listDocuments())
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
    const backup = await buildBackup(remoteDocs, await getIdFormat(), undefined, await getDocumentTypes(), peopleData.people, peopleData.relations, await remoteListResearchTasks(), await remoteListProjects())
    await saveBackup(backup)
    await removeLegacyArchive()
    setLegacy(null)
    announce(`${old.documents.length} Dokumente samt Abschriften und Originalen in die lokale Datenbank übertragen und geprüft. Der alte Browserspeicher wurde entfernt.`)
  }
  useEffect(() => {
    htrStatus().then(setHtrConnection).catch(() => {})
    Promise.all([archiveStatus(), readLegacyArchive().catch(error => { setLegacyError((error as Error).message); return null })]).then(async ([status, old]) => {
      setDavStatus(status); setLegacy(old)
      if (!status.connected) { setArchiveError('Die lokale Datenbank ist noch nicht erreichbar.'); setPage('settings'); return }
      if (old) try { await transferLegacy(old) } catch (error) { announce(`Alter Browserbestand: ${(error as Error).message}`) }
      await loadRemote()
    }).catch(error => { setPage('overview'); setArchiveError((error as Error).message) }).finally(() => setReady(true))
  }, [])
  useEffect(() => {
    if (!ready || !davStatus.connected) return
    let active = true
    const synchronize = async () => {
      if (!active || document.visibilityState !== 'visible' || saveStateRef.current !== 'saved' || refreshInProgress.current || busy || htrBusy || settingsDraftDirty || (page === 'research' && researchDirtyRef.current) || (page === 'projects' && projectDirtyRef.current)) return
      try {
        const revision = await remoteGetRevision()
        setArchiveError('')
        if (!active || !revision || revision === remoteRevision.current || saveStateRef.current !== 'saved') return
        refreshInProgress.current = true
        await loadRemote(true)
      } catch (error) { if (active) setArchiveError((error as Error).message) }
      finally { refreshInProgress.current = false }
    }
    const timer = window.setInterval(synchronize, 4000)
    document.addEventListener('visibilitychange', synchronize)
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', synchronize) }
  }, [ready, davStatus.connected, page, busy, htrBusy, settingsDraftDirty])
  async function retryArchive() {
    setBusy(true)
    try {
      await flushChanges()
      const status = await archiveStatus()
      setDavStatus(status)
      await loadRemote(true)
    } catch (error) { setArchiveError((error as Error).message) }
    finally { setBusy(false) }
  }
  useEffect(() => {
    if (!ready || !archiveError || !davStatus.connected) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !busy && saveStateRef.current === 'saved' && !researchDirtyRef.current) void loadRemote(true).catch(() => {})
    }, 15000)
    return () => window.clearInterval(timer)
  }, [ready, archiveError, davStatus.connected, busy])
  async function refresh() { assignDocs(await listDocuments()) }
  async function refreshPeople() { const data = await remoteListPeople(); peopleRef.current = data.people; setPeople(data.people); setRelations(data.relations) }
  async function refreshResearch() { const tasks = await remoteListResearchTasks(); researchRef.current = tasks; setResearchTasks(tasks) }
  async function refreshProjects() { const list = await remoteListProjects(); projectsRef.current = list; setProjects(list) }
  function openDoc(doc: ArchiveDocument, tab: DetailTab = 'transcript') {
    if (!setPage('detail')) return
    setPeopleInput(doc.people.join(', ')); setTagsInput(doc.tags.join(', '))
    setSelectedId(doc.id); setActiveAsset(0); setDetailTab(tab)
    window.scrollTo(0, 0)
  }
  function mutate(id: string, patch: Partial<ArchiveDocument>) {
    const next = docsRef.current.map(doc => doc.id === id ? { ...doc, ...patch, updatedAt: new Date().toISOString() } : doc)
    const changed = next.find(doc => doc.id === id)
    if (!changed) return
    assignDocs(next)
    scheduler.current!.schedule(`document:${id}`, { type: 'document', value: changed })
  }
  function retrySave(id: string) {
    const latest = docsRef.current.find(doc => doc.id === id)
    if (latest) scheduler.current!.schedule(`document:${id}`, { type: 'document', value: latest })
    void scheduler.current!.flush()
  }
  function mutateAsset(doc: ArchiveDocument, assetId: string, patch: Partial<Asset>) {
    const latest = docsRef.current.find(item => item.id === doc.id) || doc
    const transcriptChanged = patch.transcript !== undefined && latest.assets.find(asset => asset.id === assetId)?.transcript !== patch.transcript
    mutate(doc.id, { assets: latest.assets.map(asset => asset.id === assetId ? { ...asset, ...patch, ...(transcriptChanged ? { reviewedAt: undefined } : {}) } : asset), ...(transcriptChanged && latest.stage === 'verified' ? { stage: 'transcribed' as const } : {}) })
  }
  const counts = useMemo(() => docs.reduce((acc, doc) => {
    acc.total += 1
    acc.pages += doc.assets.length
    if (doc.stage === 'verified') acc.verified += 1
    else acc.open += 1
    for (const asset of doc.assets) if (assetHasText(asset)) acc.transcribed += 1
    return acc
  }, { total: 0, pages: 0, open: 0, verified: 0, transcribed: 0 }), [docs])
  async function handleCreate(files: File[], values: Partial<ArchiveDocument>, mode: ImportMode) {
    setBusy(true); setCreateProgress('')
    try {
      let first: ArchiveDocument | null = null
      const created: ArchiveDocument[] = []
      if (mode === 'separate' && files.length > 1) {
        for (let index = 0; index < files.length; index++) {
          const newDoc = await createDocument([files[index]], values, label => setCreateProgress(`Dokument ${index + 1} von ${files.length} · ${label}`))
          first ||= newDoc
          created.push(newDoc)
        }
      } else {
        first = await createDocument(files, values, label => setCreateProgress(label))
        created.push(first)
      }
      const ids = new Set(created.map(doc => doc.id))
      assignDocs([...created, ...docsRef.current.filter(doc => !ids.has(doc.id))].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)))
      if (created.length) setIdFormat(current => ({ ...current, nextNumber: Math.max(current.nextNumber, ...created.map(doc => doc.number + 1)) }))
      setShowImport(false)
      if (first) openDoc(first)
      const onlyPdf = Boolean(first && first.assets.length === 1 && first.assets[0].type === 'application/pdf')
      const skippedPdf = Boolean(first && !first.pdfCopy && !onlyPdf)
      const summary = mode === 'separate' && files.length > 1 ? `${files.length} Dokumente mit Originalen gespeichert und geprüft.` : `${first?.code} wurde mit Originalen${first?.pdfCopy ? ' und PDF-Nutzungskopie' : ''} gespeichert und geprüft.`
      announce(skippedPdf ? `${summary} Die PDF-Nutzungskopie wurde übersprungen – die Originale sind vollständig gespeichert.` : summary)
    } catch (e) { announce(`Erfassen fehlgeschlagen: ${(e as Error).message}`) }
    finally { setBusy(false); setCreateProgress('') }
  }
  async function handleDelete(doc: ArchiveDocument) {
    if (!window.confirm(`${doc.code} einschließlich aller Dateien und Abschriften endgültig löschen?`)) return
    try { await flushChanges(); await deleteDocument(doc.id); await refresh(); await refreshResearch(); await refreshProjects(); setSelectedId(null); setPage('archive'); announce(`${doc.code} wurde gelöscht.`) }
    catch (e) { announce(`Löschen fehlgeschlagen: ${(e as Error).message}`) }
  }
  async function handleAddPages(files: FileList | null) {
    if (!selected || !files?.length) return
    const { files: accepted, problems } = await prepareFiles(files)
    if (!accepted.length) { announce(problems[0] ? problems.join(' · ') : 'Bitte JPEG, PNG, WebP, HEIC oder PDF wählen.'); return }
    try {
      await flushChanges()
      const latest = docsRef.current.find(doc => doc.id === selected.id)!
      const updated = await addAssets(latest, accepted)
      await refresh(); setActiveAsset(updated.assets.length - accepted.length)
      announce(`${accepted.length} ${accepted.length === 1 ? 'Seite' : 'Seiten'} hinzugefügt.`)
    } catch (e) { announce(`Hinzufügen fehlgeschlagen: ${(e as Error).message}`) }
    if (addPagesInput.current) addPagesInput.current.value = ''
  }
  async function handleReplaceMissing(picked: File) {
    if (!selected) return
    const latest = docsRef.current.find(doc => doc.id === selected.id)
    const previous = latest?.assets[activeAsset]
    if (!latest || !previous) return
    const prepared = await prepareFile(picked)
    if (!prepared.ok) { announce(`${picked.name}: ${prepared.reason}`); return }
    const file = prepared.file
    const replacement: Asset = { ...previous, type: file.type || previous.type, size: file.size, blob: file, missing: false, forceUpload: true }
    const updated = { ...latest, assets: latest.assets.map((asset, index) => index === activeAsset ? replacement : asset) }
    setSaveState('saving')
    try {
      await flushChanges()
      await saveDocument(updated)
      await refresh()
      setSaveState('saved')
      announce(`Originaldatei ${previous.name} wurde auf dem Server ersetzt.`)
    } catch (error) {
      setSaveState('error')
      announce(`Originaldatei konnte nicht ersetzt werden: ${(error as Error).message}`)
    }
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
    const raw = isRawFile(currentAsset)
    if (!raw && !['image/jpeg', 'image/png'].includes(currentAsset.type)) { announce('Für HTR bitte ein JPEG-, PNG- oder RAW-Bild auswählen.'); return }
    if (!raw && currentAsset.size > 20 * 1024 * 1024) { announce('Das Bild darf höchstens 20 MB groß sein.'); return }
    setHtrBusy(true); setHtrProgress('Bild wird übertragen …')
    try {
      const source = await remoteLoadAsset(selected.id, currentAsset)
      if (source.missing) throw new Error('Die Originaldatei fehlt auf dem Server.')
      let payload: Blob = source.blob
      if (raw) {
        const preview = await embeddedJpeg(source.blob)
        if (!preview) throw new Error('Keine eingebettete Vorschau in dieser RAW-Datei.')
        payload = new Blob([preview.bytes as BlobPart], { type: 'image/jpeg' })
      }
      if (payload.size > 20 * 1024 * 1024) throw new Error('Das Bild darf höchstens 20 MB groß sein.')
      const job = await htrStart(payload, htrModel)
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
    try { await flushChanges(); const complete = await remoteHydrateDocuments(docsRef.current, value => setProgress(Math.round(value * 70))); await exportBackup(complete, idFormat, value => setProgress(70 + Math.round(value * .3)), kinds, peopleRef.current, relations, researchRef.current, projectsRef.current); announce('Vollständiges Backup wurde heruntergeladen.') }
    catch (e) { announce(`Export fehlgeschlagen: ${(e as Error).message}`) }
    finally { setBusy(false) }
  }
  async function handlePdfDownload() {
    if (!selected || busy) return
    setBusy(true)
    try {
      await flushChanges()
      const latest = docsRef.current.find(doc => doc.id === selected.id)
      if (!latest) return
      const prepared = await remoteEnsurePdfCopy(latest)
      if (!prepared.pdfCopy?.blob) throw new Error('Für diese Quelle konnte keine PDF-Nutzungskopie erstellt werden. Die Originaldateien können einzeln oder als ZIP heruntergeladen werden.')
      downloadFile(prepared.pdfCopy.blob, `${latest.code.replaceAll('/', '-')}.pdf`)
      announce('PDF-Nutzungskopie heruntergeladen.')
    } catch (error) { announce(`PDF-Download fehlgeschlagen: ${(error as Error).message}`) }
    finally { setBusy(false) }
  }
  async function handleOriginalsExport() {
    setBusy(true); setProgress(0)
    try {
      await flushChanges()
      const hydrated = await remoteHydrateDocuments(docsRef.current, value => setProgress(Math.round(value * 55)))
      const readyForExport: ArchiveDocument[] = []
      for (let index = 0; index < hydrated.length; index++) {
        const doc = hydrated[index]
        const pdfReady = doc.assets.length === 1 && doc.assets[0].type === 'application/pdf' ? doc : await remoteEnsurePdfCopy(doc).catch(() => doc)
        readyForExport.push(pdfReady)
        setProgress(55 + Math.round((index + 1) / Math.max(1, hydrated.length) * 20))
      }
      await exportOriginalsZip(readyForExport, value => setProgress(75 + Math.round(value * .25)))
      announce('Originaldateien und verfügbare PDFs wurden als ZIP heruntergeladen. Hinweise zu nicht erzeugbaren PDFs stehen im ZIP-README.')
    } catch (error) { announce(`Originalexport fehlgeschlagen: ${(error as Error).message}`) }
    finally { setBusy(false); setProgress(0) }
  }
  async function handleServerBackup() {
    setBusy(true); setProgress(0)
    try {
      await flushChanges()
      const complete = await remoteHydrateDocuments(docsRef.current, value => setProgress(Math.round(value * 70)))
      const blob = await buildBackup(complete, idFormat, value => setProgress(70 + Math.round(value * .3)), kinds, peopleRef.current, relations, researchRef.current, projectsRef.current)
      const saved = await saveBackup(blob)
      announce(`Vollbackup in der lokalen Datenbank gespeichert: ${saved.path}`)
    } catch (e) { announce(`Server-Backup fehlgeschlagen: ${(e as Error).message}`) }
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
      await flushChanges()
      const result = await applyBackup(pendingBackup)
      await refresh(); await refreshPeople(); await refreshResearch(); await refreshProjects(); const format = await getIdFormat(); setIdFormat(format); setFormatDraft(format); setKinds(await getDocumentTypes())
      setPendingBackup(null)
      announce(`Importiert: ${result.added} neu, ${result.replaced} aktualisiert${result.renumbered ? `, ${result.renumbered} neu nummeriert` : ''}.`)
    } catch (e) { announce(`Import fehlgeschlagen: ${(e as Error).message}`) }
    finally { setBusy(false) }
  }
  async function handleSaveFormat() {
    setBusy(true)
    try {
      await flushChanges()
      const saved = await saveIdFormat(formatDraft)
      setIdFormat(saved); setFormatDraft(saved); await refresh(); await refreshProjects()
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
  async function createKind(name: string): Promise<string | null> {
    const cleaned = name.trim()
    if (!cleaned) return null
    const existing = kinds.find(kind => kind.toLocaleLowerCase('de') === cleaned.toLocaleLowerCase('de'))
    if (existing) return existing
    try {
      const updated = await saveDocumentTypes([...kinds, cleaned])
      setKinds(updated)
      announce(`Quellenart „${cleaned}“ hinzugefügt.`)
      return cleaned
    } catch (error) { announce((error as Error).message); return null }
  }
  async function removeKind(kind: string) {
    if (docs.some(doc => doc.kind === kind)) { announce('Dieser Typ wird noch von Dokumenten verwendet. Benenne ihn um oder ändere zuerst diese Dokumente.'); return }
    try { setKinds(await saveDocumentTypes(kinds.filter(item => item !== kind))); announce('Dokumenttyp entfernt.') }
    catch (e) { announce((e as Error).message) }
  }
  async function importDav() {
    setBusy(true)
    try {
      await flushChanges()
      if (legacy) await transferLegacy(legacy)
      if (davForm.replace && !window.confirm('Der vorhandene lokale Bestand wird durch den WebDAV-Bestand ersetzt. Vorher wird die Datenbankdatei gesichert. Fortfahren?')) return
      const result = await importWebDav({ url: davForm.url, folder: davForm.folder, username: davForm.username, password: davForm.password, replace: davForm.replace })
      setDavForm(form => ({ ...form, password: '', replace: false }))
      await loadRemote()
      await archiveStatus().then(setDavStatus).catch(() => {})
      setPage('overview')
      announce(`WebDAV-Bestand importiert: ${result.documents} Dokumente, ${result.assets} Originale, ${result.people} Personen und ${result.researchTasks} Forschungsfragen. Die Datenbank ist ab jetzt der einzige Speicher.`)
    } catch (e) { announce(`WebDAV-Import: ${(e as Error).message}`) }
    finally { setBusy(false) }
  }
  async function useRemoteArchive() {
    try { await flushChanges(); await loadRemote(); announce('Archiv aus der lokalen Datenbank neu geladen.') }
    catch (e) { announce((e as Error).message) }
  }
  async function createPerson(name: string): Promise<Person> {
    await flushChanges()
    const person = await remoteCreatePerson(name)
    await refreshPeople()
    return person
  }
  function changePerson(person: Person) {
    peopleRef.current = peopleRef.current.map(item => item.id === person.id ? person : item)
    setPeople(peopleRef.current)
    scheduler.current!.schedule(`person:${person.id}`, { type: 'person', value: person })
  }
  async function deletePerson(person: Person) {
    await flushChanges(); await remoteDeletePerson(person.id); await refreshPeople(); await refresh(); await refreshResearch()
    announce(`${person.code} wurde gelöscht.`)
  }
  async function addRelation(input: Omit<Relation, 'id' | 'createdAt'>) {
    await flushChanges(); await remoteAddRelation(input); await refreshPeople()
  }
  async function deleteRelation(id: string) {
    await flushChanges(); await remoteDeleteRelation(id); await refreshPeople()
  }
  async function createResearchTask(title: string) {
    await flushChanges()
    const task = await remoteCreateResearchTask(title)
    await refreshResearch()
    return task
  }
  async function saveResearchTask(task: ResearchTask) {
    await flushChanges()
    await remoteSaveResearchTask(task)
    await refreshResearch(); await refreshProjects()
  }
  async function deleteResearchTask(id: string) {
    await flushChanges()
    await remoteDeleteResearchTask(id)
    await refreshResearch(); await refreshProjects()
  }
  async function refreshSignatureFormat() {
    const format = await getIdFormat()
    setIdFormat(format); setFormatDraft(format)
    return format
  }
  async function createProject(name: string, question: string) {
    await flushChanges()
    const project = await remoteCreateProject(name, question)
    await refreshProjects(); await refreshResearch(); await refreshSignatureFormat()
    return project
  }
  async function saveProject(project: Project) {
    await flushChanges()
    const saved = await remoteSaveProject(project)
    await refreshProjects(); await refreshResearch(); await refreshSignatureFormat()
    return saved
  }
  async function deleteProject(id: string) {
    await flushChanges()
    await remoteDeleteProject(id)
    await refreshProjects(); await refreshResearch()
  }
  function assignDocument(documentId: string, projectId: string) {
    mutate(documentId, { projectId: projectId || undefined })
  }
  function openProjectCandidate(projectId: string, candidateId?: string) {
    if (!setPage('projects')) return
    setProjectFocus({ projectId, candidateId })
  }
  function openProjectResearch(projectId: string) {
    const task = researchTasks.find(item => item.projectId === projectId)
    if (!task) { announce('Für dieses Projekt ist noch keine Forschungsfrage gespeichert. Trage eine Frage ein und speichere das Projekt.'); return }
    setSelectedResearchId(task.id); setPage('research')
  }
  function linkDocument(doc: ArchiveDocument, personId: string, linked: boolean) {
    mutate(doc.id, { personIds: linked ? Array.from(new Set([...(doc.personIds || []), personId])) : (doc.personIds || []).filter(id => id !== personId) })
  }

  const sourceTotal = docs.length + openCandidates(projects).length
  return <div className="app-shell">
    <aside className="sidebar">
      <button className="brand" onClick={() => setPage('overview')}><div className="brand-mark"><Archive size={22} strokeWidth={1.8} /></div><div><strong>aktenwerk<span>.</span></strong><small>FORSCHUNGSARCHIV</small></div></button>
      <div className="nav-caption">ARCHIV</div>
      <nav>
        <button className={page === 'overview' ? 'active' : ''} onClick={() => setPage('overview')}><LayoutDashboard size={18} /> Arbeitsplatz</button>
        <button className={page === 'archive' || page === 'detail' ? 'active' : ''} onClick={() => setPage('archive')}><FolderOpen size={18} /> Quellenkatalog <span className="nav-count">{archiveLoaded ? sourceTotal : '—'}</span></button>
        <button className={page === 'people' ? 'active' : ''} onClick={() => setPage('people')}><UsersRound size={18} /> Personen <span className="nav-count">{archiveLoaded ? people.length : '—'}</span></button>
        <button className={page === 'projects' ? 'active' : ''} onClick={() => setPage('projects')}><FolderKanban size={18} /> Projekte <span className="nav-count">{archiveLoaded ? projects.length : '—'}</span></button>
        <button className={page === 'research' ? 'active' : ''} onClick={() => setPage('research')}><ListTodo size={18} /> Forschung <span className="nav-count">{researchTasks.filter(task => task.status !== 'answered').length}</span></button>
        <button className={page === 'register' ? 'active' : ''} onClick={() => setPage('register')}><BookOpenText size={18} /> Register & Aufgaben</button>
      </nav>
      <div className="sidebar-spacer" />
      <div className="sidebar-helper"><span className="overline">ARBEITSWEISE</span><strong>Jeden Befund belegen.</strong><p>Fundstellen dokumentieren, Abschriften prüfen und Schlussfolgerungen nachvollziehbar begründen.</p></div>
      <nav className="bottom-nav"><button className={page === 'settings' ? 'active' : ''} onClick={() => setPage('settings')}><Settings2 size={18} /> Archiv & Export</button></nav>
    </aside>
    <main className="main">
      <header className="topbar"><div className="mobile-brand"><Archive size={19} /> aktenwerk.</div><div className="breadcrumb">FORSCHUNGSARCHIV <span>/</span> {page === 'overview' ? 'Arbeitsplatz' : page === 'archive' ? 'Quellenkatalog' : page === 'detail' ? selected?.code : page === 'people' ? 'Personen' : page === 'projects' ? 'Projekte' : page === 'research' ? 'Forschung' : page === 'register' ? 'Register & Aufgaben' : 'Archiv & Export'}</div><div className="topbar-actions"><div className={`global-save ${saveState}`} role="status">{saveState === 'saving' ? <><LoaderCircle size={14} className="spin" /> Speichere …</> : saveState === 'error' ? <button onClick={() => void scheduler.current!.flush()}>Speichern erneut versuchen</button> : <><CheckCircle2 size={14} /> Gespeichert</>}</div><button className="top-search" title="Archivsuche (Strg/⌘ + K)" onClick={() => { setPage('archive'); setTimeout(() => document.getElementById('archive-search')?.focus(), 50) }}><Search size={18} /><span>Suche</span></button><button className="icon-btn theme-toggle" onClick={cycleTheme} aria-label={`Darstellung: ${themeLabel(theme)} – wechseln`} title={`Darstellung: ${themeLabel(theme)}${theme === 'auto' ? ' (System)' : ''} – klicken zum Umschalten`}>{theme === 'auto' ? <Monitor size={17} /> : theme === 'dark' ? <Moon size={17} /> : <Sun size={17} />}</button><button className="top-add" disabled={!davStatus.connected} onClick={() => setShowImport(true)}><Plus size={17} /> Erfassen</button></div></header>
      {archiveError && archiveLoaded && <div className="connection-notice" role="alert"><CircleHelp size={17} /><span>Archivverbindung gestört. Angezeigte Daten können veraltet sein. {archiveError}</span><button className="text-link" disabled={busy} onClick={retryArchive}>Erneut verbinden</button></div>}
      <Suspense fallback={<div className="loading"><LoaderCircle className="spin" /> Ansicht wird geöffnet …</div>}>{!ready ? <div className="loading"><LoaderCircle className="spin" /> Archiv wird geöffnet …</div>
        : !davStatus.connected ? <div className="content setup-page"><h1>Archiv nicht erreichbar.</h1><p>{archiveError || 'Bitte die Archiv-API prüfen und die Seite neu laden.'}</p><button className="primary-btn" onClick={() => window.location.reload()}>Erneut versuchen</button></div>
        : archiveError && !archiveLoaded && page !== 'settings' ? <div className="content archive-unavailable"><div className="panel"><CircleHelp size={32} /><span className="overline accent">ARCHIVVERBINDUNG</span><h1>Der Bestand ist gerade nicht erreichbar.</h1><p>Die Anwendung läuft. Der verbundene Archivspeicher konnte nicht gelesen werden. Nach erfolgreicher Wiederverbindung wird dein Bestand hier geladen.</p><div className="method-note" role="alert">{archiveError}</div><div className="settings-actions"><button className="primary-btn" disabled={busy} onClick={retryArchive}>{busy ? <LoaderCircle size={16} className="spin" /> : <RotateCw size={16} />} Erneut verbinden</button><button className="secondary-btn" onClick={() => setPage('settings')}>Speicherverbindung anzeigen</button></div><small>Bei geöffnetem Fenster wird die Verbindung alle 15 Sekunden erneut geprüft.</small></div></div>
        : page === 'overview' ? <WorkspacePage docs={docs} tasks={researchTasks} peopleCount={people.length} openSource={openDoc} openResearch={id => { setSelectedResearchId(id || null); setPage('research') }} openCatalog={() => setPage('archive')} capture={() => setShowImport(true)} />
          : page === 'people' ? <PeoplePage people={people} relations={relations} docs={docs} createPerson={createPerson} changePerson={changePerson} deletePerson={deletePerson} addRelation={addRelation} deleteRelation={deleteRelation} linkDocument={linkDocument} openDocument={openDoc} announce={announce} saveState={saveState} />
          : page === 'projects' ? <ProjectsPage projects={projects} docs={docs} idFormat={idFormat} initialProjectId={projectFocus?.projectId} initialCandidateId={projectFocus?.candidateId} createProject={createProject} saveProject={saveProject} deleteProject={deleteProject} assignDocument={assignDocument} openDocument={openDoc} openResearch={openProjectResearch} announce={announce} onDirtyChange={reportProjectDirty} />
          : page === 'research' ? <ResearchPage initialTaskId={selectedResearchId} tasks={researchTasks} people={people} docs={docs} projects={projects} createTask={createResearchTask} saveTask={saveResearchTask} deleteTask={deleteResearchTask} openDocument={openDoc} openProject={projectId => openProjectCandidate(projectId)} announce={announce} onDirtyChange={reportResearchDirty} />
          : page === 'archive' ? <SourceCatalog docs={docs} projects={projects} kinds={kinds} query={query} setQuery={setQuery} openSource={openDoc} openCandidate={openProjectCandidate} capture={() => setShowImport(true)} announce={announce} />
              : page === 'register' ? <RegisterPage docs={docs} openDoc={openDoc} />
              : page === 'detail' && selected ? <DetailView kinds={kinds} createKind={createKind} people={people} projects={projects} doc={selected} activeAsset={activeAsset} setActiveAsset={setActiveAsset} detailTab={detailTab} setDetailTab={setDetailTab} onBack={() => setPage('archive')} onDelete={() => handleDelete(selected)} onAddPages={handleAddPages} onReplaceMissing={handleReplaceMissing} addPagesInput={addPagesInput} onMove={moveAsset} onRemoveAsset={removeAsset} onHtr={handleHtr} htrBusy={htrBusy} htrProgress={htrProgress} htrConnected={htrConnection.connected} saveState={saveState} onRetry={() => retrySave(selected.id)} onDownloadPdf={handlePdfDownload} downloadBusy={busy} announce={announce} onSettings={() => setPage('settings')} mutate={mutate} mutateAsset={mutateAsset} peopleInput={peopleInput} setPeopleInput={setPeopleInput} tagsInput={tagsInput} setTagsInput={setTagsInput} />
              : <div className="content settings-page"><div className="page-heading"><div><span className="overline accent">ARCHIV VERWALTEN</span><h1>Archiv & Export</h1><p>Signaturen anpassen, vollständige Backups erstellen und Daten wieder einlesen.</p></div></div><div className="settings-grid"><section className="settings-card htr-card"><div className="card-heading"><span className="card-icon"><ScanText size={20} /></span><div><span className="overline">HANDSCHRIFT</span><h2>Kurrent & Sütterlin lesen</h2></div></div><p>Transkribus bietet spezialisierte Modelle für historische deutsche Handschriften. Erkennung ist optional; Qualität hängt von Schrift, Scan und Modell ab. Der Entwurf bleibt getrennt von deiner Abschrift.</p><div className="field"><label htmlFor="htr-model">Erkennungsmodell</label><select id="htr-model" value={htrModel} onChange={e => setHtrModel(Number(e.target.value))}><option value={36508}>German Kurrent and Sütterlin</option><option value={265149}>German Genius Super Model</option></select></div>{htrConnection.connected ? <div className="dav-connected"><strong>Verbunden als {htrConnection.username}</strong><button className="secondary-btn" onClick={disconnectHtr}>Verbindung trennen</button></div> : <div className="htr-login"><div className="field-row"><div className="field"><label htmlFor="htr-user">Transkribus-Benutzername</label><input id="htr-user" autoComplete="username" value={htrCredentials.username} onChange={e => setHtrCredentials({ ...htrCredentials, username: e.target.value })} /></div><div className="field"><label htmlFor="htr-password">Passwort</label><input id="htr-password" type="password" autoComplete="off" value={htrCredentials.password} onChange={e => setHtrCredentials({ ...htrCredentials, password: e.target.value })} /></div></div><button className="secondary-btn" disabled={busy || !htrCredentials.username || !htrCredentials.password} onClick={connectHtr}>Transkribus verbinden</button></div>}<small>Für die Transkribus-API ist ein passender Tarif erforderlich. Zugangsdaten werden nicht im Archiv oder Browser gespeichert; die Server-Sitzung endet beim Neustart.</small></section><section className="settings-card storage-card"><div className="card-heading"><span className="card-icon"><FolderOpen size={20} /></span><div><span className="overline">SPEICHERORT</span><h2>Lokale Datenbank</h2></div></div><p>Originale, Abschriften, Steckbriefe und Forschungsfragen werden in einer SQLite-Datenbank auf diesem Server gespeichert. Im Browser und in WebDAV entsteht kein dauerhaftes Archiv. Die Datenbank wird beim Start automatisch auf den neuesten Schemastand migriert.</p><div className="dav-connected"><strong>SQLite · Schema {davStatus.database?.schemaVersion ?? '…'}</strong><span>{davStatus.database ? `${davStatus.database.documents} Dokumente · ${davStatus.database.files} Dateien · ${fileSize(davStatus.database.fileBytes)}` : 'Datenbank wird geladen …'}</span><small>{davStatus.database?.updatedAt ? `Letzte Änderung: ${formatDate(davStatus.database.updatedAt)}` : 'Noch keine Änderungen gespeichert.'}</small><div className="settings-actions"><button className="secondary-btn" onClick={useRemoteArchive}>Archiv neu laden</button></div></div><div className="htr-login"><h3>Einmalig aus WebDAV importieren</h3><p>Für die Migration wird der WebDAV-Ordner genau einmal gelesen. Originale, PDF-Nutzungskopien, Personen, Beziehungen und Forschungsfragen landen danach ausschließlich in der lokalen Datenbank; WebDAV wird nicht weiter verwendet.</p>{davStatus.import?.webdavConfigured && <div className="method-note">Ein automatischer Import ist per <code>AKTENWERK_IMPORT_WEBDAV_*</code> vorbereitet und läuft beim Start, solange die Datenbank leer ist.</div>}<div className="field"><label htmlFor="dav-url">WebDAV-Datei-URL</label><input id="dav-url" value={davForm.url} onChange={e => setDavForm({ ...davForm, url: e.target.value })} placeholder="https://cloud.example/remote.php/dav/files/benutzer/" /></div><div className="field-row"><div className="field"><label htmlFor="dav-folder">Archivordner</label><input id="dav-folder" value={davForm.folder} onChange={e => setDavForm({ ...davForm, folder: e.target.value })} /></div><div className="field"><label htmlFor="dav-user">Benutzername</label><input id="dav-user" autoComplete="username" value={davForm.username} onChange={e => setDavForm({ ...davForm, username: e.target.value })} /></div></div><div className="field"><label htmlFor="dav-password">App-Passwort</label><input id="dav-password" type="password" autoComplete="off" value={davForm.password} onChange={e => setDavForm({ ...davForm, password: e.target.value })} /></div><label className="checkline"><input type="checkbox" checked={davForm.replace} onChange={e => setDavForm({ ...davForm, replace: e.target.checked })} /> Vorhandene lokale Daten ersetzen (die Datenbankdatei wird vorher gesichert)</label><button className="primary-btn" disabled={busy || !davForm.url || !davForm.username || !davForm.password} onClick={importDav}>{busy ? <LoaderCircle className="spin" size={17} /> : <UploadCloud size={17} />} {busy ? 'WebDAV wird gelesen und importiert …' : 'In die lokale Datenbank importieren'}</button></div>{legacy && <div className="migration-note"><strong>Alter Browserbestand wartet auf Übertragung</strong><p>Er bleibt erhalten, bis alle Daten geprüft und in der lokalen Datenbank gesichert sind.</p><button className="secondary-btn" disabled={busy} onClick={async () => { setBusy(true); try { await transferLegacy(legacy); await loadRemote() } catch (e) { announce((e as Error).message) } finally { setBusy(false) } }}>Jetzt übertragen</button></div>}{legacyError && <div className="migration-note error">Alter Browserbestand konnte nicht gelesen werden: {legacyError}. Er bleibt erhalten.</div>}</section><section className="settings-card id-card"><div className="card-heading"><span className="card-icon"><GripVertical size={20} /></span><div><span className="overline">ORDNUNG</span><h2>Signaturformat</h2></div></div><p>Ändere, wie die fortlaufenden IDs angezeigt werden. Das Jahr ist kein Teil der Signatur und kann unbekannt bleiben. Interne Dokument-IDs bleiben erhalten; bestehende Signaturen werden entsprechend aktualisiert.</p><div className="id-example"><span>VORSCHAU</span><strong>{formatCode(Math.max(1, Number(formatDraft.nextNumber) || 1), formatDraft)}</strong></div><div className="format-fields"><div className="field"><label htmlFor="format-prefix">Kürzel</label><input id="format-prefix" maxLength={12} value={formatDraft.prefix} onChange={e => setFormatDraft({ ...formatDraft, prefix: e.target.value })} placeholder="AF" /></div><div className="field"><label htmlFor="format-separator">Trennzeichen</label><select id="format-separator" value={formatDraft.separator} onChange={e => setFormatDraft({ ...formatDraft, separator: e.target.value })}><option value="-">Bindestrich (-)</option><option value="/">Schrägstrich (/)</option><option value="_">Unterstrich (_)</option><option value="">Keines</option></select></div><div className="field"><label htmlFor="format-padding">Ziffern</label><input id="format-padding" type="number" min="2" max="9" value={formatDraft.padding} onChange={e => setFormatDraft({ ...formatDraft, padding: Number(e.target.value) })} /></div><div className="field"><label htmlFor="format-next">Nächste Nummer</label><input id="format-next" type="number" min="1" value={formatDraft.nextNumber} onChange={e => setFormatDraft({ ...formatDraft, nextNumber: Number(e.target.value) })} /></div></div><button className="primary-btn" disabled={busy} onClick={handleSaveFormat}><Check size={17} /> Format speichern</button></section><section className="settings-card backup-card"><div className="card-heading"><span className="card-icon"><Archive size={20} /></span><div><span className="overline">DATENSICHERUNG</span><h2>Alles mitnehmen</h2></div></div><p>Das ZIP-Backup enthält Originaldateien, Metadaten, Steckbriefe, Beziehungen, Forschungsfragen, Abschriften, HTR-Entwürfe, CSV-Tabellen und Prüfsummen. Eine zusätzliche ZIP-Datei kann in der lokalen Datenbank abgelegt werden.</p><div className="settings-stat"><span>{docs.length} Dokumente</span><span>{counts.pages} Dateien</span><span>{counts.transcribed} Seiten mit Text</span></div><div className="settings-actions"><button className="primary-btn" disabled={busy} onClick={handleExport}>{busy ? <LoaderCircle className="spin" size={17} /> : <Download size={17} />} Vollbackup als ZIP</button><button className="secondary-btn" disabled={busy} onClick={handleOriginalsExport}><FileImage size={17} /> Originale & PDFs als ZIP</button><button className="secondary-btn" disabled={busy} onClick={handleServerBackup}><UploadCloud size={17} /> Vollbackup in Datenbank ablegen</button><button className="secondary-btn" disabled={busy} onClick={() => backupInput.current?.click()}><UploadCloud size={17} /> Backup importieren</button><button className="secondary-btn" onClick={() => exportCatalog(docs)}><FileText size={17} /> Katalog als CSV</button></div>{busy && progress > 0 && <div className="progress-track"><span style={{ width: `${progress}%` }} /></div>}<input ref={backupInput} type="file" accept=".zip,application/zip" hidden onChange={e => handleInspectBackup(e.target.files?.[0])} /></section><section className="settings-card type-card"><div className="card-heading"><span className="card-icon"><FileText size={20} /></span><div><span className="overline">KATALOG</span><h2>Dokumenttypen</h2></div></div><p>Ergänze eigene Kategorien und passe vorhandene Bezeichnungen an. Beim Umbenennen werden zugehörige Dokumente aktualisiert.</p><div className="type-list">{kinds.map(kind => <div className="type-row" key={kind}>{editingKind === kind ? <><input aria-label={`${kind} umbenennen`} value={editingKindValue} onChange={e => setEditingKindValue(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') renameKind(); if (e.key === 'Escape') setEditingKind(null) }} /><button onClick={renameKind} aria-label="Umbenennung speichern"><Check size={17} /></button><button onClick={() => setEditingKind(null)} aria-label="Umbenennung abbrechen"><X size={17} /></button></> : <><span>{kind}</span><small>{docs.filter(doc => doc.kind === kind).length} Dokumente</small><button onClick={() => { setEditingKind(kind); setEditingKindValue(kind) }} aria-label={`${kind} bearbeiten`}>Bearbeiten</button><button onClick={() => removeKind(kind)} aria-label={`${kind} entfernen`}><Trash2 size={16} /></button></>}</div>)}</div><div className="type-add"><input aria-label="Neuer Dokumenttyp" placeholder="Neuer Dokumenttyp" value={newKind} onChange={e => setNewKind(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addKind() }} /><button className="secondary-btn" onClick={addKind}><Plus size={16} /> Hinzufügen</button></div></section></div><div className="settings-foot"><CircleHelp size={19} /><div><strong>Wo liegen meine Daten?</strong><p>Dauerhaft in der lokalen SQLite-Datenbank dieses Servers (im Container unter <code>/data</code>). Geöffnete Daten liegen vorübergehend im Arbeitsspeicher. Sichere ein ZIP zusätzlich an einem zweiten Ort.</p></div></div></div>}
      </Suspense>
    </main>
    {davStatus.connected && showImport && <ImportModal kinds={kinds} busy={busy} status={createProgress} createKind={createKind} onClose={() => setShowImport(false)} onCreate={handleCreate} />}
    {pendingBackup && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setPendingBackup(null) }}><div className="restore-modal" role="dialog" aria-modal="true" aria-labelledby="restore-title"><div className="modal-head"><div><span className="overline accent">BACKUP PRÜFEN</span><h2 id="restore-title">Archiv importieren</h2></div><button className="icon-btn" onClick={() => setPendingBackup(null)} aria-label="Schließen"><X size={20} /></button></div><div className="modal-body"><div className="restore-summary"><div><strong>{pendingBackup.documents.length}</strong><span>Dokumente</span></div><div><strong>{pendingBackup.documents.reduce((n, d) => n + d.assets.length, 0)}</strong><span>Dateien</span></div><div><strong>{fileSize(pendingBackup.size)}</strong><span>Backupgröße</span></div></div><p>{pendingBackup.people.length} Steckbriefe, {pendingBackup.relations.length} Beziehungen und {pendingBackup.researchTasks.length} Forschungsfragen enthalten.</p><p>Backup vom {formatDate(pendingBackup.exportedAt)}. Vorhandene Dokumente mit derselben internen ID werden aktualisiert. Andere Einträge bleiben erhalten. Bei Nummernkonflikten erhält ein importiertes Dokument eine freie Nummer.</p><p>Die Originaldateien wurden anhand ihrer Prüfsummen geprüft, sofern das Backup solche enthält.</p></div><div className="modal-footer"><button className="plain-btn" onClick={() => setPendingBackup(null)}>Abbrechen</button><button className="primary-btn" disabled={busy} onClick={handleApplyBackup}>{busy ? <LoaderCircle className="spin" size={17} /> : <UploadCloud size={17} />} Import starten</button></div></div></div>}
    {toast && <div className="toast" role="status"><Info size={17} />{toast}<button onClick={() => setToast('')} aria-label="Hinweis schließen"><X size={15} /></button></div>}
    <div className="mobile-nav"><button className={page === 'overview' ? 'active' : ''} onClick={() => setPage('overview')}><LayoutDashboard size={20} />Arbeitsplatz</button><button className={page === 'archive' || page === 'detail' ? 'active' : ''} onClick={() => setPage('archive')}><FolderOpen size={20} />Quellen</button><button className="mobile-add" disabled={!davStatus.connected} onClick={() => setShowImport(true)} aria-label="Erfassen"><Plus size={22} /></button><button className={page === 'people' ? 'active' : ''} onClick={() => setPage('people')}><UsersRound size={20} />Personen</button><button className={page === 'projects' ? 'active' : ''} onClick={() => setPage('projects')}><FolderKanban size={20} />Projekte</button><button className={page === 'research' ? 'active' : ''} onClick={() => setPage('research')}><ListTodo size={20} />Forschung</button><button className={page === 'settings' ? 'active' : ''} onClick={() => setPage('settings')}><Settings2 size={20} />Mehr</button></div>
  </div>
}

function RegisterPage({ docs, openDoc }: { docs: ArchiveDocument[]; openDoc: (doc: ArchiveDocument) => void }) {
  const [tab, setTab] = useState<'tasks' | 'people' | 'places' | 'timeline'>('tasks')
  const people = Array.from(new Set(docs.flatMap(doc => doc.people))).sort((a, b) => a.localeCompare(b, 'de'))
  const places = Array.from(new Set(docs.map(doc => doc.place).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'de'))
  const dated = docs.filter(doc => doc.dateStatus !== 'unknown' && documentDate(doc)).sort((a, b) => documentDateSort(a).localeCompare(documentDateSort(b)))
  const tasks = docs.filter(doc => doc.stage !== 'verified' || doc.assets.some(asset => asset.ocrText && !asset.transcript))
  const entries = tab === 'people' ? people.map(value => ({ value, items: docs.filter(doc => doc.people.includes(value)) })) : tab === 'places' ? places.map(value => ({ value, items: docs.filter(doc => doc.place === value) })) : []
  return <div className="content register-page"><div className="page-heading"><div><span className="overline accent">QUELLEN ERSCHLIESSEN</span><h1>Register & Aufgaben</h1><p>Offene Arbeit finden und Personen, Orte sowie Datierungen im Bestand erkunden.</p></div></div><div className="register-tabs">{([['tasks','Arbeitsliste'],['people','Personen'],['places','Orte'],['timeline','Zeitleiste']] as const).map(([key,label]) => <button key={key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{label}</button>)}</div>{tab === 'tasks' ? <div className="register-list">{tasks.length ? tasks.map(doc => <button key={doc.id} className="register-entry" onClick={() => openDoc(doc)}><span><strong>{doc.title}</strong><small>{doc.code} · {STAGES[stageIndex(doc.stage)].label} · {doc.assets.filter(asset => !asset.transcript).length} Seiten ohne Abschrift</small></span><ArrowRight size={17} /></button>) : <div className="empty-list"><CheckCircle2 size={30} /><h2>Keine offenen Aufgaben</h2></div>}</div> : tab === 'timeline' ? <div className="register-list">{dated.length ? dated.map(doc => <button key={doc.id} className="register-entry" onClick={() => openDoc(doc)}><em>{doc.dateStatus === 'approx' ? 'ca. ' : ''}{documentDate(doc)}</em><span><strong>{doc.title}</strong><small>{doc.code} · {doc.place || 'Ort offen'}</small></span><ArrowRight size={17} /></button>) : <div className="empty-list"><CalendarDays size={30} /><h2>Noch keine Datierungen</h2></div>}</div> : <div className="register-list">{entries.length ? entries.map(entry => <div className="register-group" key={entry.value}><h2>{entry.value} <small>{entry.items.length}</small></h2>{entry.items.map(doc => <button key={doc.id} className="register-entry" onClick={() => openDoc(doc)}><span><strong>{doc.title}</strong><small>{doc.code} · {documentDate(doc) || 'Jahr unbekannt'}</small></span><ArrowRight size={17} /></button>)}</div>) : <div className="empty-list"><BookOpenText size={30} /><h2>Noch keine Einträge</h2><p>Trage {tab === 'people' ? 'Personen' : 'Orte'} in den Metadaten deiner Dokumente ein.</p></div>}</div>}</div>
}

type DetailViewProps = {
  kinds: string[]
  createKind: (name: string) => Promise<string | null>
  people: Person[]
  projects: Project[]
  doc: ArchiveDocument
  activeAsset: number
  setActiveAsset: (index: number) => void
  detailTab: DetailTab
  setDetailTab: (tab: DetailTab) => void
  onBack: () => void
  onDelete: () => void
  onReplaceMissing: (file: File) => void
  onAddPages: (files: FileList | null) => void
  addPagesInput: React.RefObject<HTMLInputElement | null>
  onMove: (direction: -1 | 1) => void
  onRemoveAsset: () => void
  onHtr: () => void
  htrBusy: boolean
  htrProgress: string
  htrConnected: boolean
  saveState: 'saved' | 'saving' | 'error'
  onRetry: () => void
  onDownloadPdf: () => void
  downloadBusy: boolean
  announce: (message: string) => void
  onSettings: () => void
  mutate: (id: string, patch: Partial<ArchiveDocument>) => void
  mutateAsset: (doc: ArchiveDocument, assetId: string, patch: Partial<Asset>) => void
  peopleInput: string
  setPeopleInput: (value: string) => void
  tagsInput: string
  setTagsInput: (value: string) => void
}
function DetailView({
  kinds, createKind, people, projects, doc, activeAsset, setActiveAsset, detailTab, setDetailTab, onBack, onDelete,
  onAddPages, onReplaceMissing, addPagesInput, onMove, onRemoveAsset, onHtr, htrBusy, htrProgress, htrConnected, saveState, onRetry, onDownloadPdf, downloadBusy, announce, onSettings,
  mutate, mutateAsset, peopleInput, setPeopleInput, tagsInput, setTagsInput,
}: DetailViewProps) {
  const asset = doc.assets[activeAsset]
  async function copyFullCitation() {
    try { await navigator.clipboard.writeText(sourceCitation(doc)); announce(`Vollzitat für ${doc.code} kopiert.`) }
    catch { announce('Das Zitat konnte nicht kopiert werden. Du findest es in den Metadaten unter „Provenienz und Zitierangaben“.'); }
  }
  return <div className="content detail-page">
    <button className="back-link" onClick={onBack}><ArrowLeft size={17} /> Quellenkatalog</button>
    <div className="detail-heading">
      <div>
        <span className="overline accent">{doc.code} · {doc.kind}</span>
        <h1>{doc.title}</h1>
        <div className="detail-sub">
          <span><CalendarDays size={15} />{doc.dateStatus === 'unknown' ? 'Datum unbekannt' : documentDate(doc) || 'Datum offen'}</span>
          <span><MapPin size={15} />{doc.place || 'Ort offen'}</span>
          <span><FileImage size={15} />{doc.assets.length} {doc.assets.length === 1 ? 'Datei' : 'Dateien'}</span>
          {doc.projectId && <span>Projekt {projects.find(project => project.id === doc.projectId)?.code || 'zugeordnet'}</span>}
        </div>
      </div>
      <div className="detail-actions">
        <button className="secondary-btn" onClick={copyFullCitation} title="Vollzitat mit Signatur kopieren"><Copy size={17} /> <span>Zitat</span></button>
        <button className="secondary-btn" disabled={downloadBusy || !doc.assets.length} onClick={onDownloadPdf}><FileText size={17} /> <span>{downloadBusy ? 'Bitte warten …' : 'PDF herunterladen'}</span></button>
        <button className="secondary-btn" onClick={() => exportText(doc)}><ArrowDownToLine size={17} /> <span>Abschrift</span></button>
        <button className="icon-btn danger-quiet" onClick={onDelete} aria-label="Dokument löschen" title="Dokument löschen"><Trash2 size={18} /></button>
      </div>
    </div>
    <div className="stage-bar">{STAGES.map((item, index) => <button key={item.value} className={`stage-step ${stageIndex(doc.stage) >= index ? 'done' : ''} ${doc.stage === item.value ? 'current' : ''}`} onClick={() => mutate(doc.id, { stage: item.value })}><span>{stageIndex(doc.stage) > index ? <Check size={14} /> : String(index + 1).padStart(2, '0')}</span>{item.label}</button>)}</div>
    <div className="detail-grid">
      <div className="preview-column" id="document-original">
        <AssetPreview doc={doc} active={activeAsset} setActive={setActiveAsset} onMove={onMove} onDelete={onRemoveAsset} onReplaceMissing={onReplaceMissing} onAnnotate={(assetId, next) => mutateAsset(doc, assetId, { annotations: next })} />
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
            <div className="transcript-review"><label><input type="checkbox" checked={Boolean(asset.reviewedAt)} disabled={!asset.transcript.trim()} onChange={event => mutateAsset(doc, asset.id, { reviewedAt: event.target.checked ? new Date().toISOString() : undefined })} /> Abschrift am Original geprüft</label><small>{asset.reviewedAt ? `Geprüft am ${formatDate(asset.reviewedAt)}` : 'Textänderungen setzen die Prüfung dieser Seite zurück.'}</small></div>
            <div className="field"><label htmlFor="page-notes">Lesenotizen & Unsicherheiten</label><textarea id="page-notes" rows={3} value={asset.notes} onChange={e => mutateAsset(doc, asset.id, { notes: e.target.value })} placeholder="Unklare Namen, alternative Lesarten, beschädigte Stellen …" /></div>
            <details className="ocr-details"><summary><ScanText size={17} /> Kurrent & Sütterlin erkennen <ChevronRight size={16} /></summary><div className="ocr-inside"><p>Transkribus liest Handschrift mit spezialisierten HTR-Modellen. Das Ergebnis ist ein Entwurf und muss am Original geprüft werden. Erst nach dem Start wird dieses Bild an Transkribus gesendet; dafür können dort Credits anfallen.</p>{htrConnected ? <button className="secondary-btn" disabled={htrBusy || !['image/jpeg', 'image/png'].includes(asset.type) && !isRawFile(asset)} onClick={onHtr}>{htrBusy ? <LoaderCircle className="spin" size={17} /> : <ScanText size={17} />}{htrBusy ? htrProgress : 'Diese Seite mit HTR lesen'}</button> : <button className="secondary-btn" onClick={onSettings}>Transkribus in den Einstellungen verbinden <ArrowRight size={15} /></button>}{!['image/jpeg', 'image/png'].includes(asset.type) && !isRawFile(asset) && <small>HTR benötigt ein JPEG-, PNG- oder RAW-Bild mit eingebetteter Vorschau.</small>}<div className="field"><label htmlFor="ocr-raw">HTR-Entwurf</label><textarea id="ocr-raw" rows={5} value={asset.ocrText} onChange={e => mutateAsset(doc, asset.id, { ocrText: e.target.value })} placeholder="Erkannter Text erscheint hier und bleibt von der geprüften Abschrift getrennt." /></div>{asset.ocrText && <button className="text-link" onClick={() => { if (!asset.transcript || window.confirm('Vorhandene Abschrift durch den HTR-Entwurf ersetzen?')) mutateAsset(doc, asset.id, { transcript: asset.ocrText }) }}>In Abschrift übernehmen <ArrowRight size={15} /></button>}</div></details>
          </> : <div className="editor-empty"><BookOpenText size={27} /><strong>Füge zuerst eine Seite hinzu.</strong><p>Dann kannst du direkt neben dem Original transkribieren.</p></div>}
          <div className={`save-indicator ${saveState}`}><CheckCircle2 size={15} /> {saveState === 'saving' ? 'Änderungen werden gespeichert …' : saveState === 'error' ? <>Speichern fehlgeschlagen <button className="text-link" onClick={onRetry}>Erneut versuchen</button></> : 'Änderungen gesichert'}</div>
        </div> : <div className="editor-body">
          <div className="editor-intro"><span className="overline">QUELLENANGABEN</span><h2>Dokument beschreiben</h2><p>Herkunft und Kontext sind später genauso wichtig wie der gelesene Text.</p></div>
          <div className="field"><label htmlFor="doc-title">Titel</label><input id="doc-title" value={doc.title} onChange={e => mutate(doc.id, { title: e.target.value })} placeholder="z. B. Brief von Anna an Karl" /></div>
          <div className="field"><label htmlFor="doc-date-status">Datierung</label><select id="doc-date-status" value={doc.dateStatus} onChange={e => mutate(doc.id, { dateStatus: e.target.value as ArchiveDocument['dateStatus'] })}><option value="known">Bekannt</option><option value="approx">Ungefähr</option><option value="unknown">Unbekannt</option></select></div><div className="field-row"><div className="field"><label htmlFor="doc-kind">Dokumenttyp</label><select id="doc-kind" value={doc.kind} onChange={async e => { if (e.target.value === '__new') { const name = window.prompt('Neue Quellenart'); if (name) { const created = await createKind(name); if (created) mutate(doc.id, { kind: created }) } } else mutate(doc.id, { kind: e.target.value }) }}>{kinds.map(kind => <option key={kind}>{kind}</option>)}<option value="__new">＋ Neue Quellenart …</option></select></div><div className="field"><label htmlFor="doc-year">Jahr</label><input id="doc-year" inputMode="numeric" disabled={doc.dateStatus === "unknown"} value={doc.year} onChange={e => mutate(doc.id, { year: e.target.value })} placeholder="1924" /></div></div>
          <div className="field"><label htmlFor="doc-exact-date">Genaues Datum <span>Tag, Monat, Jahr</span></label><input id="doc-exact-date" type="date" disabled={doc.dateStatus === "unknown"} value={doc.dateISO || ''} onChange={e => mutate(doc.id, exactDatePatch(doc, e.target.value))} /><small>Nur ausfüllen, wenn der Tag bekannt ist. Das Jahr wird übernommen.</small></div>
          <div className="field"><label htmlFor="doc-date">Datum oder Zeitraum <span>auch ungefähr</span></label><input id="doc-date" disabled={doc.dateStatus === "unknown"} value={doc.dateLabel} onChange={e => mutate(doc.id, { dateLabel: e.target.value })} placeholder="z. B. ca. März 1924 oder 1920–1925" /></div>
          <div className="field"><label htmlFor="doc-place">Ort</label><input id="doc-place" value={doc.place} onChange={e => mutate(doc.id, { place: e.target.value })} placeholder="Ort der Entstehung oder des Geschehens" /></div>
          <div className="field"><label htmlFor="doc-people">Erwähnte Namen als Freitext <span>ohne sichere Zuordnung</span></label><input id="doc-people" value={peopleInput} onChange={e => { setPeopleInput(e.target.value); mutate(doc.id, { people: splitList(e.target.value) }) }} placeholder="Anna Müller, Karl Schmidt" /></div>
          <div className="field"><label htmlFor="doc-person-link">Mit Steckbrief verknüpfen</label><select id="doc-person-link" value="" onChange={e => { if (e.target.value) mutate(doc.id, { personIds: Array.from(new Set([...(doc.personIds || []), e.target.value])) }) }}><option value="">Person auswählen</option>{people.filter(person => !(doc.personIds || []).includes(person.id)).map(person => <option value={person.id} key={person.id}>{person.name} · {person.code}</option>)}</select><div className="linked-people">{(doc.personIds || []).map(id => { const person = people.find(item => item.id === id); return person ? <span key={id}>{person.name} <small>{person.code}</small><button aria-label={`${person.name} entfernen`} onClick={() => mutate(doc.id, { personIds: (doc.personIds || []).filter(item => item !== id) })}><X size={13} /></button></span> : null })}</div></div><div className="field"><label htmlFor="doc-tags">Schlagwörter <span>durch Kommas trennen</span></label><input id="doc-tags" value={tagsInput} onChange={e => { setTagsInput(e.target.value); mutate(doc.id, { tags: splitList(e.target.value) }) }} placeholder="Familie, Reise, Schule" /></div>
          <div className="field-row"><div className="field"><label htmlFor="doc-source">Herkunft / Sammlung</label><input id="doc-source" value={doc.source} onChange={e => mutate(doc.id, { source: e.target.value })} placeholder="Nachlass Großmutter" /></div><div className="field"><label htmlFor="doc-reference">Archivsignatur <span>extern, nicht die Aktenwerk-Signatur</span></label><input id="doc-reference" value={doc.reference} onChange={e => mutate(doc.id, { reference: e.target.value })} placeholder="Karton 2, Mappe 4" /><small>Die Aktenwerk-Signatur {doc.code} wird automatisch vergeben und ist nicht bearbeitbar.</small></div></div>
          <div className="field"><label htmlFor="doc-project">Projekt</label><select id="doc-project" value={doc.projectId || ''} onChange={e => mutate(doc.id, { projectId: e.target.value })}><option value="">Keinem Projekt zugeordnet</option>{projects.map(project => <option key={project.id} value={project.id}>{project.code} · {project.name}</option>)}</select><small>Quellen mit Projektzuordnung erscheinen zusätzlich im Projekteditor.</small></div>
          <div className="field"><label htmlFor="doc-summary">Kurzbeschreibung</label><textarea id="doc-summary" rows={3} value={doc.summary} onChange={e => mutate(doc.id, { summary: e.target.value })} placeholder="Worum geht es?" /></div>
          <div className="field"><label htmlFor="doc-notes">Notizen & offene Fragen</label><textarea id="doc-notes" rows={3} value={doc.notes} onChange={e => mutate(doc.id, { notes: e.target.value })} placeholder="Vermutungen, Quellenhinweise …" /></div>
          <SourceFields doc={doc} announce={announce} onChange={description => mutate(doc.id, { description })} />
          <div className={`save-indicator ${saveState}`}><CheckCircle2 size={15} /> {saveState === 'saving' ? 'Änderungen werden gespeichert …' : saveState === 'error' ? <>Speichern fehlgeschlagen <button className="text-link" onClick={onRetry}>Erneut versuchen</button></> : 'Änderungen gesichert'}</div>
        </div>}
      </section>
    </div>
  </div>
}

function ImportModal({ kinds, busy, status, createKind, onClose, onCreate }: { kinds: string[]; busy: boolean; status?: string; createKind: (name: string) => Promise<string | null>; onClose: () => void; onCreate: (files: File[], values: Partial<ArchiveDocument>, mode: ImportMode) => void }) {
  const [files, setFiles] = useState<File[]>([])
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState(kinds[0] || 'Sonstiges')
  const [year, setYear] = useState('')
  const [exactDate, setExactDate] = useState('')
  const [mode, setMode] = useState<ImportMode>('one')
  const [drag, setDrag] = useState(false)
  const [fileIssue, setFileIssue] = useState('')
  const [fileNote, setFileNote] = useState('')
  const [cameraOpen, setCameraOpen] = useState(false)
  const [cameraError, setCameraError] = useState('')
  const [cameraBusy, setCameraBusy] = useState(false)
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null)
  const [cameraDevices, setCameraDevices] = useState<MediaDeviceInfo[]>([])
  const [cameraDeviceId, setCameraDeviceId] = useState('')
  const [facing, setFacing] = useState<'environment' | 'user'>('environment')
  const [mirrored, setMirrored] = useState(false)
  const [shotFlash, setShotFlash] = useState(false)
  const [cameraResolution, setCameraResolution] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const cameraFront = useRef<HTMLInputElement>(null)
  const cameraVideo = useRef<HTMLVideoElement>(null)
  const cameraRequest = useRef(0)
  const manualCamera = useRef(false)
  const flashTimer = useRef(0)
  const onCloseRef = useRef(onClose)
  const cameraOpenRef = useRef(false)
  const isAppleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  useEffect(() => { onCloseRef.current = onClose })
  useEffect(() => { cameraOpenRef.current = cameraOpen }, [cameraOpen])
  useEffect(() => () => window.clearTimeout(flashTimer.current), [])
  async function add(list: FileList | null) {
    if (!list?.length) return
    setFileIssue(''); setFileNote('')
    const picked = await prepareFiles(list)
    if (picked.files.length) {
      setFiles(old => [...old, ...picked.files])
      if (!title) setTitle(picked.files[0].name.replace(/\.[^.]+$/, '').replace(/[_-]/g, ' '))
    }
    setFileNote(picked.notes.join(' · '))
    if (picked.problems.length) setFileIssue(picked.problems.slice(0, 2).join(' · ') + (picked.problems.length > 2 ? ` · +${picked.problems.length - 2} weitere` : ''))
  }
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (cameraOpenRef.current) stopCamera()
      else onCloseRef.current()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  function stopCamera() {
    cameraRequest.current++
    cameraStream?.getTracks().forEach(track => track.stop())
    setCameraStream(null); setCameraOpen(false); setCameraBusy(false); setCameraResolution('')
  }
  function cameraFailure(error: unknown): string {
    const name = error instanceof DOMException ? error.name : ''
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') return 'Der Browser hat keinen Kamerazugriff. Erlaube Kamera für Aktenwerk in den Website-Einstellungen oder nutze unten die Systemkamera.'
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return 'Es wurde keine Kamera gefunden. Schließe andere Apps oder nutze unten die Systemkamera.'
    if (name === 'NotReadableError' || name === 'TrackStartError') return 'Die Kamera ist gerade von einer anderen App belegt. Schließe diese App oder nutze unten die Systemkamera.'
    if (name === 'OverconstrainedError') return 'Diese Kamera ist momentan nicht verfügbar. Wechsle die Kamera oder nutze unten die Systemkamera.'
    return 'Die Kamera konnte nicht geöffnet werden. Prüfe, ob sie angeschlossen und nicht belegt ist, oder nutze unten die Systemkamera.'
  }
  function requestBestStream(constraints: MediaTrackConstraints): Promise<MediaStream> {
    return navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: CAPTURE_WIDTH }, height: { ideal: CAPTURE_HEIGHT }, ...constraints },
      audio: false,
    })
  }
  function streamSettings(stream?: MediaStream | null): MediaTrackSettings {
    return stream?.getVideoTracks?.()[0]?.getSettings?.() || {}
  }
  function streamPixels(stream?: MediaStream | null): number {
    const settings = streamSettings(stream)
    return (settings.width || 0) * (settings.height || 0)
  }
  function stopStream(stream?: MediaStream | null) { stream?.getTracks().forEach(track => track.stop()) }
  async function upgradeToBest(first: MediaStream, requestId: number): Promise<MediaStream | 'stale'> {
    let best = first
    let bestPixels = streamPixels(first)
    if (bestPixels >= MIN_SHARP_PIXELS) return best
    const found = await navigator.mediaDevices.enumerateDevices?.().catch(() => undefined)
    const activeId = streamSettings(first).deviceId || ''
    const front = /front|vorder|facetime|selfie/i
    const onFront = front.test(first.getVideoTracks()[0]?.label || '')
    const candidates = (found || [])
      .filter(device => device.kind === 'videoinput' && device.deviceId && device.deviceId !== activeId)
      .filter(device => onFront || !front.test(device.label))
      .sort((a, b) => Number(front.test(a.label)) - Number(front.test(b.label)))
    for (const device of candidates) {
      if (requestId !== cameraRequest.current) { stopStream(best); return 'stale' }
      let candidate: MediaStream
      try { candidate = await requestBestStream({ deviceId: { exact: device.deviceId } }) }
      catch { continue }
      const pixels = streamPixels(candidate)
      if (pixels > bestPixels * 1.4) { stopStream(best); best = candidate; bestPixels = pixels }
      else stopStream(candidate)
      if (bestPixels >= CAPTURE_WIDTH * CAPTURE_HEIGHT * 0.9) break
    }
    if (requestId !== cameraRequest.current) { stopStream(best); return 'stale' }
    return best
  }
  async function startCamera(deviceId: string, camFacing: 'environment' | 'user'): Promise<'ok' | 'error' | 'stale'> {
    const requestId = ++cameraRequest.current
    stopStream(cameraStream)
    setCameraStream(null); setCameraBusy(true); setCameraError(''); setCameraResolution('')
    try {
      let stream = await requestBestStream(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: camFacing } })
      if (!deviceId && !manualCamera.current) {
        const upgraded = await upgradeToBest(stream, requestId)
        if (upgraded === 'stale') return 'stale'
        stream = upgraded
      }
      if (requestId !== cameraRequest.current) { stopStream(stream); return 'stale' }
      const track = stream.getVideoTracks()[0]
      void track?.applyConstraints?.({ advanced: [{ focusMode: 'continuous' } as unknown as MediaTrackConstraintSet] }).catch(() => undefined)
      setCameraStream(stream)
      const settings = streamSettings(stream)
      if (settings.deviceId) setCameraDeviceId(settings.deviceId)
      if (settings.width && settings.height) setCameraResolution(`${settings.width} × ${settings.height}`)
      void navigator.mediaDevices.enumerateDevices?.()
        .then(list => setCameraDevices(list.filter(device => device.kind === 'videoinput' && device.deviceId)))
        .catch(() => {})
      return 'ok'
    } catch (error) {
      if (requestId !== cameraRequest.current) return 'stale'
      setCameraBusy(false)
      setCameraError(cameraFailure(error))
      return 'error'
    }
  }
  async function openCamera() {
    setCameraError('')
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      if (isAppleMobile) { camera.current?.click(); return }
      setCameraOpen(true); setCameraBusy(false)
      setCameraError('macOS erlaubt Kamerazugriff nur über HTTPS oder localhost. Wenn Aktenwerk auf diesem Mac läuft, öffne http://localhost:4184. Andernfalls nutze die HTTPS-Adresse und erlaube die Kamera in den Website-Einstellungen – oder unten die Systemkamera.')
      return
    }
    setCameraOpen(true); setCameraBusy(true)
    const result = await startCamera(manualCamera.current ? cameraDeviceId : '', facing)
    if (result === 'error' && isAppleMobile) { setCameraOpen(false); setCameraBusy(false); camera.current?.click() }
  }
  async function switchCamera() {
    if (cameraDevices.length > 1) {
      const index = cameraDevices.findIndex(device => device.deviceId === cameraDeviceId)
      const next = cameraDevices[(index + 1 + cameraDevices.length) % cameraDevices.length]
      manualCamera.current = true
      setCameraDeviceId(next.deviceId)
      setMirrored(/front|vorder|facetime/i.test(next.label))
      await startCamera(next.deviceId, facing)
      return
    }
    const nextFacing = facing === 'environment' ? 'user' : 'environment'
    setFacing(nextFacing); setCameraDeviceId(''); setMirrored(nextFacing === 'user')
    await startCamera('', nextFacing)
  }
  async function pickCamera(deviceId: string) {
    const device = cameraDevices.find(item => item.deviceId === deviceId)
    manualCamera.current = true
    setCameraDeviceId(deviceId)
    setMirrored(Boolean(device && /front|vorder|facetime/i.test(device.label)))
    await startCamera(deviceId, facing)
  }
  useEffect(() => {
    if (!cameraStream || !cameraVideo.current) return
    cameraVideo.current.srcObject = cameraStream
    void cameraVideo.current.play().catch(() => {})
    setCameraBusy(false)
  }, [cameraStream])
  useEffect(() => () => { cameraStream?.getTracks().forEach(track => track.stop()) }, [cameraStream])
  async function takePhoto() {
    const video = cameraVideo.current
    if (!video?.videoWidth || !video.videoHeight || video.readyState < 2) { setCameraError('Das Kamerabild ist noch nicht bereit. Bitte kurz warten.'); return }
    const widths = [1, 0.5, 0.25]
    for (const scale of widths) {
      const width = Math.max(1, Math.round(video.videoWidth * scale))
      const height = Math.max(1, Math.round(video.videoHeight * scale))
      const canvas = document.createElement('canvas')
      canvas.width = width; canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) break
      context.drawImage(video, 0, 0, width, height)
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.97))
      canvas.width = 0; canvas.height = 0
      if (!blob) continue
      const file = new File([blob], `Aktenwerk-${new Date().toISOString().replace(/[:.]/g, '-')}.jpg`, { type: 'image/jpeg' })
      setFiles(old => [...old, file])
      if (!title) setTitle(file.name.replace(/\.jpg$/, ''))
      setShotFlash(true)
      window.clearTimeout(flashTimer.current)
      flashTimer.current = window.setTimeout(() => setShotFlash(false), 1600)
      return
    }
    setCameraError('Dieses Gerät kann die volle Kameraauflösung nicht in eine Bilddatei umwandeln. Öffne die Systemkamera oder wähle eine andere Kamera.')
  }
  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}><div className="import-modal" role="dialog" aria-modal="true" aria-labelledby="import-title"><div className="modal-head"><div><span className="overline accent">NEUER EINTRAG</span><h2 id="import-title">Dokument erfassen</h2><p>Scans, Fotos oder PDFs hinzufügen und sofort einordnen.</p></div><button className="icon-btn" onClick={onClose} aria-label="Schließen"><X size={20} /></button></div><div className="modal-body"><div className={`dropzone ${drag ? 'drag' : ''}`} onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)} onDrop={e => { e.preventDefault(); setDrag(false); add(e.dataTransfer.files) }}><UploadCloud size={27} /><strong>Dateien hier ablegen</strong><p>JPEG, PNG, WebP, HEIC, RAW/DNG oder PDF</p><div><button className="secondary-btn" onClick={() => input.current?.click()}><ImagePlus size={16} /> Dateien auswählen</button><button className="secondary-btn" onClick={openCamera}><Camera size={16} /> Foto aufnehmen</button></div><input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={e => { add(e.target.files); e.target.value = '' }} /><input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={e => { add(e.target.files); e.target.value = '' }} /><input ref={cameraFront} type="file" accept="image/*" capture="user" hidden onChange={e => { add(e.target.files); e.target.value = '' }} /></div>{fileIssue && <p className="camera-error file-issue">{fileIssue}</p>}{files.length > 0 && fileNote && <p className="file-note">{fileNote}</p>}{files.length > 0 && <div className="file-selection">{files.map((file, index) => <div key={`${file.name}-${index}`}><FileImage size={16} /><span>{file.name}</span><small>{fileSize(file.size)}</small><button aria-label={`${file.name} entfernen`} onClick={() => setFiles(old => old.filter((_, i) => i !== index))}><X size={15} /></button></div>)}</div>}{files.length > 1 && <div className="mode-switch"><label><input type="radio" name="import-mode" checked={mode === 'one'} onChange={() => setMode('one')} /> Alle Dateien als Seiten eines Dokuments</label><label><input type="radio" name="import-mode" checked={mode === 'separate'} onChange={() => setMode('separate')} /> Jede Datei als eigenes Dokument</label></div>}<div className="field"><label htmlFor="new-title">Titel <span>optional · sonst Signatur</span></label><input id="new-title" value={title} disabled={mode === 'separate' && files.length > 1} onChange={e => setTitle(e.target.value)} placeholder="z. B. Brief von Anna an Karl" /></div><div className="field-row"><div className="field"><label htmlFor="new-kind">Dokumenttyp</label><select id="new-kind" value={kind} onChange={async e => { if (e.target.value === '__new') { const name = window.prompt('Neue Quellenart'); if (name) { const created = await createKind(name); if (created) setKind(created) } } else setKind(e.target.value) }}>{kinds.map(item => <option key={item}>{item}</option>)}<option value="__new">＋ Neue Quellenart …</option></select></div><div className="field"><label htmlFor="new-year">Jahr <span>optional</span></label><input id="new-year" value={year} onChange={e => setYear(e.target.value)} placeholder="1924" inputMode="numeric" /></div></div><div className="field"><label htmlFor="new-exact-date">Genaues Datum <span>optional · Tag, Monat, Jahr</span></label><input id="new-exact-date" type="date" value={exactDate} onChange={e => { const value = e.target.value; setExactDate(value); if (value) setYear(value.slice(0, 4)) }} /><small>Nur ausfüllen, wenn der Tag bekannt ist – sonst reicht das Jahr.</small></div></div><div className="modal-footer"><button className="plain-btn" onClick={() => { void stopCamera(); onClose() }}>Abbrechen</button><button className="primary-btn" disabled={busy || (!files.length && !title.trim())} onClick={() => { void stopCamera(); onCreate(files, { title, kind, year: exactDate ? exactDate.slice(0, 4) : year, dateISO: exactDate, dateLabel: exactDate ? formatExactDate(exactDate) : '', dateStatus: exactDate || year ? 'known' : 'unknown' }, mode) }}>{busy ? <LoaderCircle className="spin" size={17} /> : <Plus size={17} />} {busy ? (status || 'Originale und PDF werden gespeichert …') : mode === 'separate' && files.length > 1 ? `${files.length} Dokumente anlegen` : 'Dokument anlegen'}</button></div></div>{cameraOpen && <div className="camera-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) stopCamera() }}><section className="camera-dialog" role="dialog" aria-modal="true" aria-label="Foto aufnehmen"><div className="camera-head"><strong>Kamera{cameraResolution && <span className="camera-count">{cameraResolution}</span>}{files.length > 0 && <span className="camera-count">{files.length} in Auswahl</span>}</strong><div className="camera-head-actions">{cameraStream && cameraDevices.length > 2 && cameraDeviceId && <select aria-label="Kamera auswählen" value={cameraDeviceId} onChange={event => void pickCamera(event.target.value)}>{cameraDevices.map((device, index) => <option key={device.deviceId} value={device.deviceId}>{device.label || `Kamera ${index + 1}`}</option>)}</select>}{cameraStream && cameraDevices.length > 1 && <button className="icon-btn" onClick={() => void switchCamera()} disabled={cameraBusy} aria-label="Kamera wechseln" title="Kamera wechseln (vorn/hinten)"><SwitchCamera size={19} /></button>}<button className="icon-btn" onClick={stopCamera} aria-label="Kamera schließen"><X size={19} /></button></div></div>{cameraStream ? <video ref={cameraVideo} className={`camera-preview${mirrored ? ' mirror' : ''}`} autoPlay playsInline muted /> : <div className="camera-state">{cameraBusy ? <LoaderCircle className="spin" size={24} /> : <Camera size={26} />}{cameraError && <p>{cameraError}</p>}{cameraError && !cameraBusy && <div className="camera-fallback"><button className="secondary-btn" onClick={() => { stopCamera(); camera.current?.click() }}><Camera size={16} /> Systemkamera hinten</button><button className="secondary-btn" onClick={() => { stopCamera(); cameraFront.current?.click() }}><Camera size={16} /> Systemkamera vorn</button></div>}</div>}{cameraError && cameraStream && <p className="camera-error">{cameraError}</p>}<div className="camera-actions"><span className="camera-status">{shotFlash ? <><Check size={15} /> Aufgenommen</> : files.length ? `${files.length} Datei(en) in der Auswahl` : 'Kamera bleibt offen – mehrere Seiten nacheinander aufnehmen'}</span><button className="secondary-btn" onClick={stopCamera}>{files.length ? 'Fertig' : 'Abbrechen'}</button><button className="primary-btn" disabled={!cameraStream || cameraBusy} onClick={takePhoto}><Camera size={17} /> Foto aufnehmen</button></div></section></div>}</div>
}
