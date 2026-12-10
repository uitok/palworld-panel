import { useEffect, useState } from 'react';

type Entry = { id: string; name: string };
export type CatalogKind = 'items' | 'pals';
type Facet = { categories: string[]; rarity?: number; english?: string; chinese?: string };
type Metadata = Record<string, { type_a?: string; element_types?: string[]; rarity?: number }>;
type LocalizedNames = Record<string, { localized_name?: string }>;
export type CatalogFacets = ReadonlyMap<string, Facet>;

// Use the existing vendored catalog as read-only metadata for entries returned by the panel.
const source = {
  items: () => Promise.all([
    import('../../../../third_party/palworld-save-pal/data/json/items.json'),
    import('../../../../third_party/palworld-save-pal/data/json/l10n/en/items.json'),
    import('../../../../third_party/palworld-save-pal/data/json/l10n/zh-Hans/items.json'),
  ]),
  pals: () => Promise.all([
    import('../../../../third_party/palworld-save-pal/data/json/pals.json'),
    import('../../../../third_party/palworld-save-pal/data/json/l10n/en/pals.json'),
    import('../../../../third_party/palworld-save-pal/data/json/l10n/zh-Hans/pals.json'),
  ]),
};
const emptyFacets: CatalogFacets = new Map();
const loads: Partial<Record<CatalogKind, Promise<CatalogFacets>>> = {};
const normalize = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

function indexFacets(metadata: Metadata, english: LocalizedNames, chinese: LocalizedNames): CatalogFacets {
  const index = new Map<string, Facet>();
  for (const [id, entry] of Object.entries(metadata)) {
    index.set(id.toLowerCase(), {
      categories: entry.element_types ?? (entry.type_a ? [entry.type_a] : []),
      rarity: entry.rarity,
      english: english[id]?.localized_name,
      chinese: chinese[id]?.localized_name,
    });
  }
  return index;
}

export function useCatalogFacets(kind: CatalogKind) {
  const [loaded, setLoaded] = useState<{ kind: CatalogKind; facets: CatalogFacets }>();
  useEffect(() => {
    let current = true;
    loads[kind] ??= source[kind]().then(([metadata, english, chinese]) => indexFacets(metadata.default, english.default, chinese.default));
    void loads[kind].then((facets) => {
      if (current) setLoaded({ kind, facets });
    }, () => {
      // Catalog entries are still searchable by backend name and ID if metadata is unavailable.
      delete loads[kind];
    });
    return () => { current = false; };
  }, [kind]);
  return loaded?.kind === kind ? loaded.facets : emptyFacets;
}

function getCatalogFacet(kind: CatalogKind, facets: CatalogFacets, id: string) {
  const key = id.toLowerCase();
  return facets.get(key)
    ?? (kind === 'pals' ? facets.get(key.replace(/^(?:boss|predator|raid)_/, '').replace(/_quest$/, '')) : undefined);
}

export function localizedCatalogName(facets: CatalogFacets, entry: Entry, english: boolean) {
  const localization = facets.get(entry.id.toLowerCase())?.english;
  return english && localization ? localization : entry.name;
}

export function matchesCatalogEntry(kind: CatalogKind, facets: CatalogFacets, entry: Entry, search: string, category = '', rarity = '') {
  const facet = getCatalogFacet(kind, facets, entry.id);
  if (category && !facet?.categories.includes(category)) return false;
  if (rarity && (facet?.rarity == null || String(facet.rarity) !== rarity)) return false;
  const needle = normalize(search);
  return !needle || [entry.id, entry.name, facet?.english, facet?.chinese].some((value) => Boolean(value && normalize(value).includes(needle)));
}

export function getCatalogFilters(kind: CatalogKind, facets: CatalogFacets, entries: Entry[]) {
  const categories = new Set<string>();
  const rarities = new Set<number>();
  for (const entry of entries) {
    const facet = getCatalogFacet(kind, facets, entry.id);
    if (!facet) continue;
    for (const category of facet.categories) categories.add(category);
    if (facet.rarity !== undefined) rarities.add(facet.rarity);
  }
  return { categories: [...categories].sort(), rarities: [...rarities].sort((a, b) => a - b) };
}
