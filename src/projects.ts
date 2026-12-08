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
  /** Stabile Kennung innerhalb des Projekts, z. B. Q1 → PJ-0001/Q1. */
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
    code: project.code || '',
    name: project.name || '',
    question: project.question || '',
    notes,
    candidates: (project.candidates || []).map((candidate, index) => normalizeCandidate({ ...candidate, code: candidate.code || `Q${index + 1}` }, created)),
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

export function candidateLabel(project: Project, candidate: SourceCandidate): string {
  return candidate.code ? `${project.code}/${candidate.code}` : project.code
}

export function nextCandidateCode(project: Project): string {
  const used = project.candidates.map(candidate => Number(candidate.code?.match(/(\d+)$/)?.[1] || 0))
  return `Q${Math.max(0, ...used) + 1}`
}

export function projectStats(project: Project): { candidates: number; linked: number; open: number; excluded: number } {
  const candidates = project.candidates || []
  const excluded = candidates.filter(item => item.status === 'excluded').length
  const linked = candidates.filter(item => item.documentId).length
  return { candidates: candidates.length, linked, open: candidates.length - linked - excluded, excluded }
}
