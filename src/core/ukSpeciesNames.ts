/**
 * The names a UK photographer uses, where the app's lists give another. The species lists the models rank are built
 * from the UK list (tools/species/uk.json) first and then the IOC World Bird List and the world reptile, mammal and
 * other lists, whose English names are not always the ones used in Britain ("Viviparous Lizard" for the common lizard).
 * These are shown instead, by scientific name, so nothing the model ranks changes and no pinned list has to be remade.
 * Only full species, never a subspecies the model cannot tell apart (the Tundra Swan stays "Tundra swan", not
 * "Bewick's swan"). Pure.
 */
export const UK_SPECIES_NAMES: Readonly<Record<string, string>> = {
  // In the UK list since the BioCLIP 2 pack was made (25 Nov), so the pack still names it from the world list.
  'Cinclus cinclus': 'White-throated dipper',
  'Zootoca vivipara': 'Common lizard',
  'Ardea alba': 'Great white egret',
  'Branta bernicla': 'Brent goose',
  'Acrocephalus scirpaceus': 'Reed warbler',
};

/** The UK name for a species when the list's own name differs, else the list's name. */
export function ukSpeciesName(scientific: string, listName: string): string {
  return UK_SPECIES_NAMES[scientific.trim()] ?? listName;
}
