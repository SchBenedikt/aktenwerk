import { Copy } from 'lucide-react'
import type { ArchiveDocument, SourceDescription } from './storage'
import { sourceCitation, sourceDescription } from './sources'

type Props = { doc: ArchiveDocument; onChange: (description: SourceDescription) => void; announce: (message: string) => void }
export default function SourceFields({ doc, onChange, announce }: Props) {
  const meta = sourceDescription(doc)
  const patch = (values: Partial<SourceDescription>) => onChange({ ...meta, ...values })
  async function copyCitation() {
    try { await navigator.clipboard.writeText(sourceCitation(doc)); announce('Quellenzitat kopiert.') }
    catch { announce('Das Zitat konnte nicht kopiert werden. Du kannst es im Zitierfeld markieren und kopieren.') }
  }
  return <div className="source-description">
    <div className="section-intro"><h3>Provenienz und Zitierangaben</h3><p>Halte Aufbewahrungsort, Bestand und genaue Fundstelle fest. Die interne Archiv-ID ersetzt die Originalsignatur nicht.</p></div>
    <div className="field-row"><div className="field"><label htmlFor="source-repository">Archiv / Aufbewahrungsort</label><input id="source-repository" value={meta.repository} onChange={event => patch({ repository: event.target.value })} placeholder="Archiv, Bibliothek oder Privatbesitz" /></div><div className="field"><label htmlFor="source-collection">Bestand / Serie</label><input id="source-collection" value={meta.collection} onChange={event => patch({ collection: event.target.value })} placeholder="z. B. Pfarrarchiv, Taufregister" /></div></div>
    <div className="field-row"><div className="field"><label htmlFor="source-creator">Urheber / Aussteller</label><input id="source-creator" value={meta.creator} onChange={event => patch({ creator: event.target.value })} placeholder="Person oder Institution" /></div><div className="field"><label htmlFor="source-folio">Blatt / Seite / Eintrag</label><input id="source-folio" value={meta.folio} onChange={event => patch({ folio: event.target.value })} placeholder="z. B. Bl. 12r–13v, Eintrag 47" /></div></div>
    <div className="field"><label htmlFor="source-url">Online-Fundstelle</label><input id="source-url" type="url" value={meta.sourceUrl} onChange={event => patch({ sourceUrl: event.target.value })} placeholder="https://…" /></div>
    <div className="field"><label htmlFor="source-accessed">Abrufdatum</label><input id="source-accessed" type="date" value={meta.accessedAt} onChange={event => patch({ accessedAt: event.target.value })} /></div>
    <div className="field"><label htmlFor="source-citation">Eigenes Quellenzitat <span>optional</span></label><textarea id="source-citation" rows={3} value={meta.citation} onChange={event => patch({ citation: event.target.value })} placeholder="Eine vollständig formulierte Zitierweise überschreibt den Vorschlag." /></div>
    <div className="citation-preview"><div><span className="overline">ZITIERVORSCHLAG</span><button className="text-link" onClick={copyCitation}><Copy size={14} /> Kopieren</button></div><textarea aria-label="Quellenzitat zum Kopieren" rows={3} readOnly value={sourceCitation(doc)} /><small>Prüfe die Angaben vor der Verwendung in einer Veröffentlichung.</small></div>
    <div className="field"><label htmlFor="source-critique">Quellenbeschreibung und Überlieferung</label><textarea id="source-critique" rows={4} value={meta.critique} onChange={event => patch({ critique: event.target.value })} placeholder="Original oder Kopie? Vollständigkeit, Erhaltungszustand, Entstehungssituation und erkennbare Grenzen." /></div>
    <div className="field"><label htmlFor="source-policy">Transkriptionsregeln</label><textarea id="source-policy" rows={3} value={meta.transcriptionPolicy} onChange={event => patch({ transcriptionPolicy: event.target.value })} placeholder="z. B. Zeilenumbrüche und Schreibweise beibehalten; Ergänzungen in [ ], unleserliche Stellen als [unleserlich]." /></div>
  </div>
}
