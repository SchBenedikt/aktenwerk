export type CandidateStatus = 'idea' | 'sought' | 'found' | 'linked' | 'excluded'

export const CANDIDATE_STATUS: Record<CandidateStatus, string> = {
  idea: 'Idee',
  sought: 'Gesucht',
  found: 'Gefunden',
  linked: 'Verknüpft',
  excluded: 'Verworfen',
}

export const CANDIDATE_KINDS = ['Kirchenbuch', 'Standesamt', 'Archiv', 'Literatur', 'Zeitung', 'Online-Quelle', 'Sonstiges']

export type SourceCandidate = {
  id: string
  /** Laufende Signatur im gemeinsamen Quellenformat, z. B. SCH-00002. */
  number: number
  code: string
  title: string
  kind: string
  repository: string
  reference: string
  url: string
  note: string
  status: CandidateStatus
  /** Archivdokument, das diesen Kandidaten später belegt. Leer, solange nichts erfasst ist. */
  documentId: string
  createdAt: string
  updatedAt: string
}

export type ProjectNote = {
  id: string
  text: string
  /** Nur freigegebene Notizzettel erscheinen in Share-Links. */
  shared: boolean
  createdAt: string
  updatedAt: string
}

export type Project = {
  id: string
  /** Laufende Signatur im gemeinsamen Quellenformat, z. B. SCH-00001. */
  number: number
  code: string
  name: string
  question: string
  notes: ProjectNote[]
  candidates: SourceCandidate[]
  createdAt: string
  updatedAt: string
}

const stamp = () => new Date().toISOString()

export function normalizeCandidate(candidate: SourceCandidate, fallbackDate = stamp()): SourceCandidate {
  const documentId = candidate.documentId || ''
  return {
    id: candidate.id,
    number: candidate.number || Number(candidate.code?.match(/(\d+)$/)?.[1] || 0),
    code: candidate.code || '',
    title: candidate.title || '',
    kind: candidate.kind || 'Sonstiges',
    repository: candidate.repository || '',
    reference: candidate.reference || '',
    url: candidate.url || '',
    note: candidate.note || '',
    status: candidate.status || (documentId ? 'linked' : 'idea'),
    documentId,
    createdAt: candidate.createdAt || fallbackDate,
    updatedAt: candidate.updatedAt || fallbackDate,
  }
}

export function normalizeNote(note: ProjectNote, fallbackDate = stamp()): ProjectNote {
  return {
    id: note.id,
    text: note.text || '',
    shared: note.shared !== false,
    createdAt: note.createdAt || fallbackDate,
    updatedAt: note.updatedAt || note.createdAt || fallbackDate,
  }
}

export function normalizeProject(project: Project): Project {
  const created = project.createdAt || stamp()
  const legacyNote = (project as { note?: string }).note?.trim() || ''
  let notes = (project.notes || []).map(note => normalizeNote(note, created))
  if (!notes.length && legacyNote) notes = [{ id: `note-${project.id}`, text: legacyNote, shared: true, createdAt: created, updatedAt: project.updatedAt || created }]
  const { note: _legacyNote, ...rest } = project as Project & { note?: string }
  return {
    ...rest,
    number: project.number || Number(project.code?.match(/(\d+)$/)?.[1] || 0),
    code: project.code || '',
    name: project.name || '',
    question: project.question || '',
    notes,
    candidates: (project.candidates || []).map(candidate => normalizeCandidate(candidate, created)),
    createdAt: created,
    updatedAt: project.updatedAt || created,
  }
}

export function linkCandidate(candidate: SourceCandidate, documentId: string): SourceCandidate {
  return {
    ...candidate,
    documentId,
    status: documentId ? (candidate.status === 'excluded' ? 'excluded' : 'linked') : candidate.status === 'linked' ? 'found' : candidate.status,
    updatedAt: stamp(),
  }
}

export function candidateLabel(candidate: SourceCandidate): string {
  return candidate.code || 'ohne Signatur'
}

export function projectStats(project: Project): { candidates: number; linked: number; open: number; excluded: number } {
  const candidates = project.candidates || []
  const excluded = candidates.filter(item => item.status === 'excluded').length
  const linked = candidates.filter(item => item.documentId).length
  return { candidates: candidates.length, linked, open: candidates.length - linked - excluded, excluded }
}
