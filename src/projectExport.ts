import JSZip from 'jszip'
import type { ArchiveDocument } from './storage'
import type { Project, SourceCandidate } from './projects'
import { candidateLabel } from './projects'

function candidateDetails(candidate: SourceCandidate): Array<[string, string]> {
  return [
    ['Urheber / Aussteller', candidate.creator], ['Bestand / Serie', candidate.collection], ['Blatt / Seite / Eintrag', candidate.folio],
    ['Zeitraum', candidate.dateLabel], ['Ort', candidate.place], ['Sprache', candidate.language], ['Überlieferung', candidate.medium],
    ['Umfang', candidate.extent], ['Erhaltung', candidate.condition], ['Rechte / Nutzung', candidate.rights],
    ['Aussagekraft', candidate.reliability], ['Quellenzitat', candidate.citation], ['Abrufdatum', candidate.accessedAt],
  ].filter((entry): entry is [string, string] => Boolean(entry[1]?.trim()))
}
import { sourceCitation } from './sources'
import { downloadFile } from './backup'

type Entry = { candidate: SourceCandidate; label: string; doc?: ArchiveDocument }

function entries(project: Project, docs: ArchiveDocument[]): Entry[] {
  return project.candidates.map(candidate => ({ candidate, label: candidateLabel(candidate), doc: docs.find(doc => doc.id === candidate.documentId) }))
}

function header(project: Project): string[] {
  return [
    `Projekt-ID: ${project.code || '—'}`,
    `Fragestellung: ${project.question || 'Noch offen.'}`,
    `Stand: ${project.updatedAt.slice(0, 10)}`,
    `Kandidaten: ${project.candidates.length}`,
  ]
}

export function projectMarkdown(project: Project, docs: ArchiveDocument[]): string {
  const lines: string[] = [`# ${project.name || 'Ohne Titel'}`, '', ...header(project).map(line => `${line}  `), '']
  lines.push('## Fragestellung', '', project.question || 'Noch offen.', '')
  const notes = project.notes.filter(note => note.text.trim())
  if (notes.length) {
    lines.push('## Notizen', '')
    for (const [index, note] of notes.entries()) {
      lines.push(`### Notizzettel ${index + 1}${note.shared ? ' · geteilt' : ' · nicht geteilt'}`, '', note.text, '')
    }
  }
  lines.push('## Quellenkandidaten', '')
  if (!project.candidates.length) lines.push('Noch keine Quellen vorgemerkt.', '')
  for (const { candidate, label, doc } of entries(project, docs)) {
    lines.push(`### ${label} · ${candidate.title || 'Ohne Bezeichnung'}`, '')
    lines.push(`- Art: ${candidate.kind || 'Sonstiges'}`)
    lines.push(`- Status: ${candidate.status}`)
    if (candidate.repository) lines.push(`- Archiv / Aufbewahrung: ${candidate.repository}`)
    if (candidate.reference) lines.push(`- Signatur / Bestand: ${candidate.reference}`)
    if (candidate.url) lines.push(`- Online-Fundstelle: ${candidate.url}`)
    for (const [name, value] of candidateDetails(candidate)) lines.push(`- ${name}: ${value}`)
    if (doc) lines.push(`- Verknüpfte Quelle: ${doc.code} · ${doc.title} (${sourceCitation(doc)})`)
    if (candidate.note) lines.push(`- Notiz: ${candidate.note}`)
    lines.push('')
  }
  const linked = entries(project, docs).filter((entry): entry is Entry & { doc: ArchiveDocument } => Boolean(entry.doc))
  lines.push('## Verknüpfte Quellen', '')
  if (!linked.length) lines.push('Noch keine Quelle mit einem Kandidaten verknüpft.', '')
  for (const { doc, label } of linked) lines.push(`- **${doc.code} · ${doc.title}** (${label}) — ${sourceCitation(doc)}`)
  lines.push('', 'Erstellt mit Aktenwerk. Dokumente, Projekte und Quellenkandidaten teilen sich eine laufende Signatur (z. B. SCH-00001) und sind damit in der Seminararbeit eindeutig zitierbar.', '')
  return lines.join('\n')
}

const latexMap: Record<string, string> = {
  '\\': '\\textbackslash{}', '&': '\\&', '%': '\\%', '$': '\\$', '#': '\\#', '_': '\\_', '{': '\\{', '}': '\\}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}',
}
const tex = (value: string) => value.replace(/[\\&%$#_{}~^]/g, character => latexMap[character])

export function projectLatex(project: Project, docs: ArchiveDocument[]): string {
  const out: string[] = [
    '\\documentclass[12pt,a4paper]{article}',
    '\\usepackage[T1]{fontenc}',
    '\\usepackage[utf8]{inputenc}',
    '\\usepackage[ngerman]{babel}',
    '\\usepackage{hyperref}',
    '\\usepackage[margin=2.5cm]{geometry}',
    '\\title{' + tex(project.name || 'Ohne Titel') + '}',
    '\\author{Aktenwerk · ' + tex(project.code || '') + '}',
    '\\date{' + project.updatedAt.slice(0, 10) + '}',
    '\\begin{document}',
    '\\maketitle',
    '\\noindent\\textbf{Projekt-ID:} ' + tex(project.code || '—') + '\\\\',
    '\\textbf{Fragestellung:} ' + tex(project.question || 'Noch offen.') + '\\\\',
    '\\textbf{Stand:} ' + project.updatedAt.slice(0, 10),
    '',
    '\\section*{Fragestellung}',
    tex(project.question || 'Noch offen.'),
    '',
  ]
  const notes = project.notes.filter(note => note.text.trim())
  if (notes.length) {
    out.push('\\section*{Notizen}')
    for (const [index, note] of notes.entries()) out.push(`\\subsection*{Notizzettel ${index + 1}${note.shared ? ' (geteilt)' : ' (nicht geteilt)'}}`, tex(note.text), '')
  }
  out.push('\\section*{Quellenkandidaten}')
  if (!project.candidates.length) out.push('Noch keine Quellen vorgemerkt.')
  for (const { candidate, label, doc } of entries(project, docs)) {
    out.push('\\subsection*{' + tex(label) + ' · ' + tex(candidate.title || 'Ohne Bezeichnung') + '}')
    out.push('\\begin{itemize}')
    out.push('\\item Art: ' + tex(candidate.kind || 'Sonstiges'))
    out.push('\\item Status: ' + tex(candidate.status))
    if (candidate.repository) out.push('\\item Archiv / Aufbewahrung: ' + tex(candidate.repository))
    if (candidate.reference) out.push('\\item Signatur / Bestand: ' + tex(candidate.reference))
    if (candidate.url) out.push('\\item Online-Fundstelle: \\url{' + candidate.url.replace(/[{}%#\\]/g, '') + '}')
    for (const [name, value] of candidateDetails(candidate)) out.push('\\item ' + tex(name) + ': ' + tex(value))
    if (doc) out.push('\\item Verknüpfte Quelle: ' + tex(`${doc.code} · ${doc.title}`) + ' — ' + tex(sourceCitation(doc)))
    if (candidate.note) out.push('\\item Notiz: ' + tex(candidate.note))
    out.push('\\end{itemize}')
  }
  const linked = entries(project, docs).filter((entry): entry is Entry & { doc: ArchiveDocument } => Boolean(entry.doc))
  out.push('\\section*{Verknüpfte Quellen}')
  if (!linked.length) out.push('Noch keine Quelle mit einem Kandidaten verknüpft.')
  else {
    out.push('\\begin{itemize}')
    for (const { doc, label } of linked) out.push('\\item \\textbf{' + tex(`${doc.code} · ${doc.title}`) + '} (' + tex(label) + ') — ' + tex(sourceCitation(doc)))
    out.push('\\end{itemize}')
  }
  out.push('', '\\noindent\\footnotesize Erstellt mit Aktenwerk. Dokumente, Projekte und Quellenkandidaten teilen sich eine laufende Signatur (z. B. SCH-00001) und sind damit in der Seminararbeit eindeutig zitierbar.', '\\end{document}', '')
  return out.join('\n')
}

function xml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character] || character)
}

type Run = { text: string; bold?: boolean }
function runsText(runs: Run[]): string {
  return runs.map(run => `<w:r><w:rPr>${run.bold ? '<w:b/>' : ''}<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/></w:rPr><w:t xml:space="preserve">${xml(run.text)}</w:t></w:r>`).join('')
}
function paragraph(runs: Run[] | string, options: { size?: number; after?: number; before?: number } = {}): string {
  const list = typeof runs === 'string' ? [{ text: runs }] : runs
  const size = options.size ? `<w:sz w:val="${options.size}"/><w:szCs w:val="${options.size}"/>` : ''
  return `<w:p><w:pPr><w:spacing w:before="${options.before || 0}" w:after="${options.after || 120}"/>${size ? `<w:rPr>${size}</w:rPr>` : ''}</w:pPr>${runsText(list)}</w:p>`
}
const heading = (text: string) => paragraph([{ text, bold: true }], { size: 30, before: 260, after: 120 })
const bullet = (label: string, value: string) => paragraph([{ text: '• ' }, ...(label ? [{ text: `${label}: `, bold: true }] : []), { text: value }], { after: 60 })

export async function buildProjectDocx(project: Project, docs: ArchiveDocument[]): Promise<Blob> {
  const body: string[] = []
  body.push(paragraph([{ text: project.name || 'Ohne Titel', bold: true }], { size: 44, after: 80 }))
  body.push(paragraph([{ text: `Projekt-ID: ${project.code || '—'} · Stand ${project.updatedAt.slice(0, 10)}` }], { after: 200 }))
  body.push(heading('Fragestellung'))
  body.push(paragraph(project.question || 'Noch offen.'))
  const notes = project.notes.filter(note => note.text.trim())
  if (notes.length) {
    body.push(heading('Notizen'))
    for (const [index, note] of notes.entries()) {
      body.push(paragraph([{ text: `Notizzettel ${index + 1}${note.shared ? ' (geteilt)' : ' (nicht geteilt)'}`, bold: true }], { before: 120, after: 60 }))
      body.push(paragraph(note.text))
    }
  }
  body.push(heading('Quellenkandidaten'))
  if (!project.candidates.length) body.push(paragraph('Noch keine Quellen vorgemerkt.'))
  for (const { candidate, label, doc } of entries(project, docs)) {
    body.push(paragraph([{ text: `${label} · ${candidate.title || 'Ohne Bezeichnung'}`, bold: true }], { before: 160, after: 80 }))
    body.push(bullet('Art', candidate.kind || 'Sonstiges'))
    body.push(bullet('Status', candidate.status))
    if (candidate.repository) body.push(bullet('Archiv / Aufbewahrung', candidate.repository))
    if (candidate.reference) body.push(bullet('Signatur / Bestand', candidate.reference))
    if (candidate.url) body.push(bullet('Online-Fundstelle', candidate.url))
    for (const [name, value] of candidateDetails(candidate)) body.push(bullet(name, value))
    if (doc) body.push(bullet('Verknüpfte Quelle', `${doc.code} · ${doc.title} — ${sourceCitation(doc)}`))
    if (candidate.note) body.push(bullet('Notiz', candidate.note))
  }
  const linked = entries(project, docs).filter((entry): entry is Entry & { doc: ArchiveDocument } => Boolean(entry.doc))
  body.push(heading('Verknüpfte Quellen'))
  if (!linked.length) body.push(paragraph('Noch keine Quelle mit einem Kandidaten verknüpft.'))
  for (const { doc, label } of linked) body.push(bullet(`${doc.code} · ${doc.title} (${label})`, sourceCitation(doc)))
  body.push(paragraph('Erstellt mit Aktenwerk. Dokumente, Projekte und Quellenkandidaten teilen sich eine laufende Signatur (z. B. SCH-00001) und sind damit in der Seminararbeit eindeutig zitierbar.', { before: 240 }))

  const document = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    body.join('') +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1418" w:right="1418" w:bottom="1418" w:left="1418"/></w:sectPr>' +
    '</w:body></w:document>'
  const zip = new JSZip()
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>')
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>')
  zip.file('word/document.xml', document)
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
  return new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })
}

function filePart(project: Project): string {
  return `aktenwerk-${project.code || 'projekt'}-${(project.name || 'projekt').replace(/[^\p{L}\p{N}-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'projekt'}`
}

export function downloadProjectMarkdown(project: Project, docs: ArchiveDocument[]): void {
  downloadFile(new Blob([projectMarkdown(project, docs)], { type: 'text/markdown;charset=utf-8' }), `${filePart(project)}.md`)
}

export function downloadProjectLatex(project: Project, docs: ArchiveDocument[]): void {
  downloadFile(new Blob([projectLatex(project, docs)], { type: 'text/x-tex;charset=utf-8' }), `${filePart(project)}.tex`)
}

export async function downloadProjectDocx(project: Project, docs: ArchiveDocument[]): Promise<void> {
  downloadFile(await buildProjectDocx(project, docs), `${filePart(project)}.docx`)
}
