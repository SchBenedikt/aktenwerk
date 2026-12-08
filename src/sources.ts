import type { ArchiveDocument, SourceDescription } from './storage'
import { documentDate } from './storage'
import type { ResearchTask } from './research'

export function sourceDescription(doc: ArchiveDocument): SourceDescription {
  return { repository: '', collection: '', creator: '', folio: '', language: '', medium: '', extent: '', condition: '', rights: '', reliability: '', sourceUrl: '', accessedAt: '', citation: '', critique: '', transcriptionPolicy: '', ...doc.description }
}

export function sourceCitation(doc: ArchiveDocument): string {
  const meta = sourceDescription(doc)
  if (meta.citation.trim()) return meta.citation.trim()
  return [meta.creator, doc.title, doc.dateStatus === 'unknown' ? 'ohne Datierung' : documentDate(doc),
    meta.repository || doc.source, meta.collection, doc.reference && `Signatur ${doc.reference}`, meta.folio,
    meta.sourceUrl, meta.accessedAt && `abgerufen am ${meta.accessedAt}`, `Aktenwerk ${doc.code}`].filter(Boolean).join(', ') + '.'
}

export function shortCitation(doc: ArchiveDocument): string { return doc.code }

export function sourceGaps(doc: ArchiveDocument): string[] {
  const meta = sourceDescription(doc)
  return [!meta.repository && !doc.source && 'Herkunft ergänzen', !doc.reference && !meta.citation && 'Fundstelle ergänzen',
    !doc.assets.length && 'Original erfassen', doc.assets.some(asset => asset.transcript.trim() && !asset.reviewedAt) && 'Abschrift prüfen']
    .filter((item): item is string => Boolean(item))
}

export function researchReadiness(task: ResearchTask): { label: string; complete: boolean }[] {
  return [
    { label: 'Forschungsfrage formuliert', complete: Boolean(task.question.trim()) },
    { label: 'Quellen zugeordnet', complete: task.documentIds.length > 0 },
    { label: 'Fundstellen dokumentiert', complete: task.documentIds.length > 0 && task.documentIds.every(id => task.sourceAssessments?.some(item => item.documentId === id && item.citation.trim())) },
    { label: 'Schlussfolgerung begründet', complete: Boolean(task.finding.trim()) },
  ]
}

export function researchReport(task: ResearchTask, docs: ArchiveDocument[]): string {
  const confidence = { open: 'Offen', tentative: 'Vorläufig', supported: 'Durch Belege gestützt' }
  const forms = { unknown: 'Ungeklärt', original: 'Original', copy: 'Abschrift oder Kopie', transcript: 'Edition / Transkription' }
  const information = { unknown: 'Ungeklärt', firsthand: 'Eigene Kenntnis / Augenzeugnis', secondhand: 'Aus zweiter Hand' }
  const evidence = { unknown: 'Noch nicht beurteilt', direct: 'Direkter Beleg', indirect: 'Indirekter Beleg', negative: 'Negativbeleg' }
  const assessments = task.sourceAssessments || []
  const sources = task.documentIds.map((id, index) => {
    const doc = docs.find(item => item.id === id)
    const assessment = assessments.find(item => item.documentId === id)
    return `### [${index + 1}] ${doc?.title || id}\n\n${assessment?.citation || (doc ? sourceCitation(doc) : 'Quelle nicht mehr im Archiv')}\n\nÜberlieferung: ${forms[assessment?.sourceForm || 'unknown']}; Informationsnähe: ${information[assessment?.information || 'unknown']}; Aussagewert: ${evidence[assessment?.evidence || 'unknown']}.\n\nQuellenkritik: ${assessment?.limits || 'Noch nicht dokumentiert.'}\n`
  }).join('\n')
  const journal = (task.journal || []).map(item => `- ${item.date}: ${item.action}\n  Ergebnis: ${item.result || 'Kein Ergebnis dokumentiert.'}`).join('\n')
  return `# ${task.title}\n\nForschungsakte · Stand ${task.updatedAt.slice(0, 10)}\n\n## Frage\n\n${task.question || 'Noch offen.'}\n\n## Arbeitshypothese\n\n${task.hypothesis || 'Keine festgehalten.'}\n\n## Vorgehen\n\n${task.method || 'Noch offen.'}\n\n## Quellen und Belege\n\n${sources || 'Keine Quellen zugeordnet.'}\n## Widersprüche und offene Punkte\n\n${task.conflicts || 'Keine dokumentiert; dies belegt keine Widerspruchsfreiheit.'}\n\n## Schlussfolgerung\n\n${task.finding || 'Noch offen.'}\n\nEinordnung: ${confidence[task.confidence || 'open']}\n\n## Nächster Schritt\n\n${task.nextStep || 'Noch offen.'}\n\n## Forschungsprotokoll\n\n${journal || 'Noch keine Einträge.'}\n`
}
