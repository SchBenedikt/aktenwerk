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

export type Project = {
  id: string
  code: string
  name: string
  question: string
  note: string
  candidates: SourceCandidate[]
  createdAt: string
  updatedAt: string
}

const stamp = () => new Date().toISOString()

export function normalizeCandidate(candidate: SourceCandidate, fallbackDate = stamp()): SourceCandidate {
  const documentId = candidate.documentId || ''
  return {
    id: candidate.id,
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

export function normalizeProject(project: Project): Project {
  return {
    ...project,
    code: project.code || '',
    name: project.name || '',
    question: project.question || '',
    note: project.note || '',
    candidates: (project.candidates || []).map(candidate => normalizeCandidate(candidate, project.createdAt)),
    createdAt: project.createdAt || stamp(),
    updatedAt: project.updatedAt || project.createdAt || stamp(),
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

export function projectStats(project: Project): { candidates: number; linked: number; open: number; excluded: number } {
  const candidates = project.candidates || []
  const excluded = candidates.filter(item => item.status === 'excluded').length
  const linked = candidates.filter(item => item.documentId).length
  return { candidates: candidates.length, linked, open: candidates.length - linked - excluded, excluded }
}
