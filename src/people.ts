export type DatePrecision = 'exact' | 'approx' | 'range' | 'unknown'
export type LifeDate = { value: string; precision: DatePrecision }
export type Person = {
  id: string
  number: number
  code: string
  name: string
  portraitAssetId: string
  aliases: string[]
  birth: LifeDate
  death: LifeDate
  birthPlace: string
  deathPlace: string
  occupation: string
  residence: string
  biography: string
  notes: string
  tags: string[]
  fields: { id: string; label: string; value: string }[]
  createdAt: string
  updatedAt: string
}
export type RelationType = 'parent' | 'partner'
export type Relation = { id: string; fromId: string; toId: string; type: RelationType; note: string; documentIds: string[]; createdAt: string }
export const emptyLifeDate = (): LifeDate => ({ value: '', precision: 'unknown' })
export const normalizePerson = (person: Person): Person => ({
  ...person, portraitAssetId: person.portraitAssetId || '', aliases: person.aliases || [], birth: person.birth || emptyLifeDate(), death: person.death || emptyLifeDate(),
  birthPlace: person.birthPlace || '', deathPlace: person.deathPlace || '', occupation: person.occupation || '',
  residence: person.residence || '', biography: person.biography || '', notes: person.notes || '',
  tags: person.tags || [], fields: person.fields || [],
})
export function yearOf(date: LifeDate): number | null {
  if (date.precision === 'unknown') return null
  const match = date.value.match(/(?<!\d)(\d{3,4})(?!\d)/)
  return match ? Number(match[1]) : null
}
export function lifeLabel(person: Person): string {
  const birth = person.birth.precision === 'unknown' ? '?' : person.birth.value || '?'
  const death = person.death.precision === 'unknown' ? '?' : person.death.value || '?'
  return `${birth} – ${death}`
}
export function personSort(a: Person, b: Person): number {
  return (yearOf(a.birth) ?? Number.MAX_SAFE_INTEGER) - (yearOf(b.birth) ?? Number.MAX_SAFE_INTEGER) || a.name.localeCompare(b.name, 'de') || a.code.localeCompare(b.code, 'de')
}
export function validateRelation(people: Person[], relations: Relation[], next: Relation): void {
  if (next.fromId === next.toId) throw new Error('Eine Person kann nicht mit sich selbst verbunden werden.')
  if (!people.some(person => person.id === next.fromId) || !people.some(person => person.id === next.toId)) throw new Error('Eine Person dieser Beziehung fehlt.')
  if (relations.some(relation => relation.type === next.type && relation.fromId === next.fromId && relation.toId === next.toId)) throw new Error('Diese Beziehung ist bereits eingetragen.')
  if (next.type === 'partner' && relations.some(relation => relation.type === 'partner' && relation.fromId === next.toId && relation.toId === next.fromId)) throw new Error('Diese Partnerschaft ist bereits eingetragen.')
  if (next.type === 'parent') {
    const children = new Map<string, string[]>()
    for (const relation of relations.filter(relation => relation.type === 'parent')) children.set(relation.fromId, [...(children.get(relation.fromId) || []), relation.toId])
    const seen = new Set<string>()
    const visit = (id: string): boolean => id === next.fromId || !seen.has(id) && (seen.add(id), (children.get(id) || []).some(visit))
    if (visit(next.toId)) throw new Error('Diese Eltern-Kind-Beziehung würde einen Kreis erzeugen.')
  }
}
export function connectedGroups(people: Person[], relations: Relation[]): { connected: Person[][]; unconnected: Person[] } {
  const byId = new Map(people.map(person => [person.id, person]))
  const adjacent = new Map(people.map(person => [person.id, new Set<string>()]))
  for (const relation of relations) {
    if (byId.has(relation.fromId) && byId.has(relation.toId)) {
      adjacent.get(relation.fromId)!.add(relation.toId)
      adjacent.get(relation.toId)!.add(relation.fromId)
    }
  }
  const seen = new Set<string>()
  const connected: Person[][] = [], unconnected: Person[] = []
  for (const person of people) {
    if (seen.has(person.id)) continue
    const stack = [person.id], group: Person[] = []
    seen.add(person.id)
    while (stack.length) {
      const id = stack.pop()!
      group.push(byId.get(id)!)
      for (const neighbor of adjacent.get(id) || []) if (!seen.has(neighbor)) { seen.add(neighbor); stack.push(neighbor) }
    }
    if (group.length === 1) unconnected.push(group[0]); else connected.push(group.sort(personSort))
  }
  return { connected: connected.sort((a, b) => personSort(a[0], b[0])), unconnected: unconnected.sort(personSort) }
}
