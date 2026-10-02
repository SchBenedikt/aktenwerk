export type ResearchStatus = 'open' | 'working' | 'answered'
export type ResearchPriority = 'normal' | 'high'

export type ResearchTask = {
  id: string
  title: string
  question: string
  status: ResearchStatus
  priority: ResearchPriority
  personIds: string[]
  documentIds: string[]
  nextStep: string
  finding: string
  createdAt: string
  updatedAt: string
}

export function normalizeResearchTask(task: ResearchTask): ResearchTask {
  return {
    ...task,
    question: task.question || '',
    status: task.status || 'open',
    priority: task.priority || 'normal',
    personIds: task.personIds || [],
    documentIds: task.documentIds || [],
    nextStep: task.nextStep || '',
    finding: task.finding || '',
  }
}

export function researchSort(a: ResearchTask, b: ResearchTask): number {
  const status = { working: 0, open: 1, answered: 2 }
  return status[a.status] - status[b.status] || (a.priority === b.priority ? 0 : a.priority === 'high' ? -1 : 1) || b.updatedAt.localeCompare(a.updatedAt)
}
