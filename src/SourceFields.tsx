import { Copy } from 'lucide-react'
import type { ArchiveDocument, SourceDescription } from './storage'
import { shortCitation, sourceCitation, sourceDescription } from './sources'

type Props = { doc: ArchiveDocument; onChange: (description: SourceDescription) => void; announce: (message: string) => void }
export default function SourceFields({ doc, onChange, announce }: Props) {
  const meta = sourceDescription(doc)
  const patch = (values: Partial<SourceDescription>) => onChange({ ...meta, ...values })
  async function copyCitation() {
    try { await navigator.clipboard.writeText(sourceCitation(doc)); announce('Quellenzitat kopiert.') }
    catch { announce('Das Zitat konnte nicht kopiert werden. Du kannst es im Zitierfeld markieren und kopieren.') }
  }
  async function copyShort() {
    try { await navigator.clipboard.writeText(shortCitation(doc)); announce(`${shortCitation(doc)} kopiert.`) }
    catch { announce('Die Signatur konnte nicht kopiert werden. Du kannst sie im Feld markieren und kopieren.') }
  }
  return <div className="source-description">
    <div className="section-intro"><h3>Provenienz und Zitierangaben</h3><p>Halte Aufbewahrungsort, Bestand und genaue Fundstelle fest. Die interne Archiv-ID ersetzt die Originalsignatur nicht.</p></div>
    <div className="field-row"><div className="field"><label htmlFor="source-repository">Archiv / Aufbewahrungsort</label><input id="source-repository" value={meta.repository} onChange={event => patch({ repository: event.target.value })} placeholder="Archiv, Bibliothek oder Privatbesitz" /></div><div className="field"><label htmlFor="source-collection">Bestand / Serie</label><input id="source-collection" value={meta.collection} onChange={event => patch({ collection: event.target.value })} placeholder="z. B. Pfarrarchiv, Taufregister" /></div></div>
    <div className="field-row"><div className="field"><label htmlFor="source-creator">Urheber / Aussteller</label><input id="source-creator" value={meta.creator} onChange={event => patch({ creator: event.target.value })} placeholder="Person oder Institution" /></div><div className="field"><label htmlFor="source-folio">Blatt / Seite / Eintrag</label><input id="source-folio" value={meta.folio} onChange={event => patch({ folio: event.target.value })} placeholder="z. B. Bl. 12r–13v, Eintrag 47" /></div></div>
    <div className="field-row"><div className="field"><label htmlFor="source-language">Sprache</label><input id="source-language" value={meta.language} onChange={event => patch({ language: event.target.value })} placeholder="Deutsch, Latein, Französisch" /></div><div className="field"><label htmlFor="source-medium">Überlieferung</label><select id="source-medium" value={meta.medium} onChange={event => patch({ medium: event.target.value })}><option value="">Ungeklärt</option><option>Original</option><option>Abschrift</option><option>Kopie</option><option>Digitalisat</option><option>Edition</option></select></div></div>
    <div className="field-row"><div className="field"><label htmlFor="source-extent">Umfang</label><input id="source-extent" value={meta.extent} onChange={event => patch({ extent: event.target.value })} placeholder="z. B. 1 Band, 240 Seiten" /></div><div className="field"><label htmlFor="source-condition">Erhaltung</label><input id="source-condition" value={meta.condition} onChange={event => patch({ condition: event.target.value })} placeholder="vollständig, beschädigt, Wasserflecken" /></div></div>
    <div className="field"><label htmlFor="source-rights">Rechte und Nutzung</label><input id="source-rights" value={meta.rights} onChange={event => patch({ rights: event.target.value })} placeholder="z. B. einsehbar, Reproduktion mit Quellenangabe erlaubt" /></div>
    <div className="field"><label htmlFor="source-reliability">Aussagekraft und Zuverlässigkeit</label><textarea id="source-reliability" rows={3} value={meta.reliability} onChange={event => patch({ reliability: event.target.value })} placeholder="Nähe zum Ereignis, Interesse des Verfassers, erkennbare Lücken oder Abhängigkeiten." /></div>
    <div className="field"><label htmlFor="source-url">Online-Fundstelle</label><input id="source-url" type="url" value={meta.sourceUrl} onChange={event => patch({ sourceUrl: event.target.value })} placeholder="https://…" /></div>
    <div className="field"><label htmlFor="source-accessed">Abrufdatum</label><input id="source-accessed" type="date" value={meta.accessedAt} onChange={event => patch({ accessedAt: event.target.value })} /></div>
    <div className="field"><label htmlFor="source-citation">Eigenes Quellenzitat <span>optional</span></label><textarea id="source-citation" rows={3} value={meta.citation} onChange={event => patch({ citation: event.target.value })} placeholder="Eine vollständig formulierte Zitierweise überschreibt den Vorschlag." /></div>
    <div className="citation-preview"><div><span className="overline">ZITIERVORSCHLAG</span><button className="text-link" onClick={copyCitation}><Copy size={14} /> Kopieren</button></div><textarea aria-label="Quellenzitat zum Kopieren" rows={3} readOnly value={sourceCitation(doc)} /><small>Prüfe die Angaben vor der Verwendung in einer Veröffentlichung.</small></div>
    <div className="citation-preview short-citation"><div><span className="overline">KURZBELEG IM TEXT</span><button className="text-link" onClick={copyShort}><Copy size={14} /> Kopieren</button></div><input aria-label="Kurzbeleg mit Signatur" readOnly value={shortCitation(doc)} onFocus={event => event.currentTarget.select()} /><small>Mit dieser Signatur verweist du im Text auf das Vollzitat. Sie wird beim Anlegen automatisch vergeben.</small></div>
    <div className="field"><label htmlFor="source-critique">Quellenbeschreibung und Überlieferung</label><textarea id="source-critique" rows={4} value={meta.critique} onChange={event => patch({ critique: event.target.value })} placeholder="Original oder Kopie? Vollständigkeit, Erhaltungszustand, Entstehungssituation und erkennbare Grenzen." /></div>
    <div className="field"><label htmlFor="source-policy">Transkriptionsregeln</label><textarea id="source-policy" rows={3} value={meta.transcriptionPolicy} onChange={event => patch({ transcriptionPolicy: event.target.value })} placeholder="z. B. Zeilenumbrüche und Schreibweise beibehalten; Ergänzungen in [ ], unleserliche Stellen als [unleserlich]." /></div>
  </div>
}
