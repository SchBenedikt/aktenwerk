export type ResearchStatus = 'open' | 'working' | 'answered'
export type ResearchPriority = 'normal' | 'high'
export type SourceAssessment = {
  documentId: string
  citation: string
  sourceForm: 'original' | 'copy' | 'transcript' | 'unknown'
  information: 'firsthand' | 'secondhand' | 'unknown'
  evidence: 'unknown' | 'direct' | 'indirect' | 'negative'
  limits: string
}

export type ResearchTask = {
  id: string
  /** Projekt, aus dem die Forschungsfrage stammt. Wird beim Projekt speichern aktualisiert. */
  projectId?: string
  title: string
  question: string
  status: ResearchStatus
  priority: ResearchPriority
  personIds: string[]
  documentIds: string[]
  nextStep: string
  finding: string
  sourceAssessments?: SourceAssessment[]
  hypothesis?: string
  method?: string
  conflicts?: string
  confidence?: 'open' | 'tentative' | 'supported'
  journal?: { id: string; date: string; action: string; result: string }[]
  createdAt: string
  updatedAt: string
}

export function normalizeResearchTask(task: ResearchTask): ResearchTask {
  return {
    ...task,
    projectId: task.projectId || '',
    question: task.question || '',
    status: task.status || 'open',
    priority: task.priority || 'normal',
    personIds: task.personIds || [],
    documentIds: task.documentIds || [],
    nextStep: task.nextStep || '',
    finding: task.finding || '',
    hypothesis: task.hypothesis || '',
    method: task.method || '',
    conflicts: task.conflicts || '',
    confidence: task.confidence || 'open',
    journal: task.journal || [],
    sourceAssessments: (task.sourceAssessments || []).filter(item => (task.documentIds || []).includes(item.documentId)),
  }
}

export function researchSort(a: ResearchTask, b: ResearchTask): number {
  const status = { working: 0, open: 1, answered: 2 }
  return status[a.status] - status[b.status] || (a.priority === b.priority ? 0 : a.priority === 'high' ? -1 : 1) || b.updatedAt.localeCompare(a.updatedAt)
}
