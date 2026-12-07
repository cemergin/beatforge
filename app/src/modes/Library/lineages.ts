// Research-backed rhythmic lineages ("family trees") connecting patterns
// across geography and centuries. Shown in PatternDetail when a pattern
// participates in a known historical transmission chain.

export interface LineageNode {
  id: string;
  note: string;
}

export interface RhythmLineage {
  id: string;
  title: string;
  summary: string;
  chain: readonly LineageNode[];
}

export const RHYTHM_LINEAGES: readonly RhythmLineage[] = [
  {
    id: 'atlantic-12-8-bell',
    title: 'The Atlantic 12/8 Bell Diaspora',
    summary: 'The 7-stroke West African standard bell timeline crossed the Middle Passage into Cuban sacred batá, Afro-Peruvian coast dances, and modern modal jazz.',
    chain: [
      { id: 'agbekor', note: 'Ewe 12/8 gankogui bell (Ghana / Togo)' },
      { id: 'ewe-3-against-4', note: '3:4 cross-rhythm over the bell' },
      { id: 'bata-chachalokefun', note: 'Yoruba-Cuban sacred batá' },
      { id: 'bembe', note: 'Afro-Cuban 6/8 bembé' },
      { id: 'jazz-afro-cuban-68', note: 'Modern Afro-Cuban jazz ride' },
    ],
  },
  {
    id: 'tresillo-to-club',
    title: 'The 3-3-2 Tresillo & Clave Lineage',
    summary: 'Born in Afro-Cuban habanera and candombe, the 3-3-2 cell became the rhythmic spine of tango, Brazilian samba, New Orleans second-line, and global club music.',
    chain: [
      { id: 'son-clave', note: 'Cuban 3-2 son clave' },
      { id: 'candombe', note: 'Uruguayan madera clave' },
      { id: 'milonga', note: 'Rioplatense 3-3-2 precursor to tango' },
      { id: 'bossa-nova', note: 'Brazilian 2-3 bossa clave' },
      { id: 'funk-second-line', note: 'New Orleans street parade groove' },
    ],
  },
  {
    id: 'aksak-belt',
    title: 'The Aksak ("Limping") Asymmetric Belt',
    summary: 'Unequal groupings of 2 and 3 eighths spread across Ottoman court usul, Anatolian folk, Iranian Khorasan, and Balkan circle dances.',
    chain: [
      { id: 'turk-aksagi', note: 'Ottoman 5/8 (2+3)' },
      { id: 'devr-i-hindi', note: 'Ottoman 7/8 (3+2+2)' },
      { id: 'khorasani-7-8', note: 'Iranian Khorasani 7/8 (3+2+2)' },
      { id: 'ruchenitsa', note: 'Bulgarian 7/8 (2+2+3)' },
      { id: 'aksak', note: 'Turkish 9/8 (2+2+2+3)' },
      { id: 'curcuna', note: 'Ottoman 10/8 (3+2+2+3)' },
    ],
  },
  {
    id: 'cajon-to-flamenco',
    title: 'Afro-Peruvian Cajón → Modern Flamenco',
    summary: 'Born in coastal Peru from wooden shipping crates, the cajón was brought to Spain by Paco de Lucía in 1977 and permanently transformed flamenco compás.',
    chain: [
      { id: 'lando', note: 'Afro-Peruvian landó (Angolan roots)' },
      { id: 'festejo', note: 'Coastal Peruvian cajón dance' },
      { id: 'solea', note: '12-beat flamenco soleá compás' },
      { id: 'buleria', note: 'Fast Jerez bulería fiesta' },
      { id: 'seguiriya', note: 'Tragic cante jondo seguiriya' },
    ],
  },
  {
    id: 'hindustani-tala-cycles',
    title: 'Hindustani & Carnatic Tāla Cycles',
    summary: 'Cyclical time counted by claps (tali) and waves (khali), transmitted orally through spoken tabla bols and Carnatic konnakol.',
    chain: [
      { id: 'dadra', note: '6-beat light classical cycle' },
      { id: 'rupak', note: '7-beat cycle starting on silent khali' },
      { id: 'keherwa', note: '8-beat folk & qawwali pulse' },
      { id: 'jhaptal', note: '10-beat asymmetric 2+3+2+3' },
      { id: 'tintal', note: '16-beat king of Hindustani tālas' },
      { id: 'adi-tala', note: 'Carnatic 8/16-beat konnakol cycle' },
    ],
  },
  {
    id: 'colotomic-gamelan',
    title: 'Javanese End-Weighted Colotomic Time',
    summary: 'Unlike Western downbeat-driven bars, Javanese gongan cycles build tension toward the final gong ageng stroke that closes and renews the circle.',
    chain: [
      { id: 'lancaran', note: 'Fast 16-beat gongan (gong on 16)' },
      { id: 'ketawang', note: 'Stately 16-beat 2-kenongan cycle' },
      { id: 'ladrang', note: '32-beat classical court gongan' },
      { id: 'kotekan', note: 'Balinese interlocking fast figuration' },
    ],
  },
  {
    id: 'breakbeat-to-dilla',
    title: 'Funk Breakbeats → Hip-Hop & Neo-Soul',
    summary: 'From James Brown’s straight 16ths on "The One" to sampled drum breaks, quantized 808s, and J Dilla’s liberated off-grid MPC drag.',
    chain: [
      { id: 'funk-funky-drummer', note: '1970 Clyde Stubblefield break' },
      { id: 'boom-bap', note: '90s East Coast sampled hip-hop' },
      { id: 'dnb-amen-break', note: 'Sped-up jungle / D&B breakbeat' },
      { id: 'rnb-neo-soul-dilla', note: 'Unquantized J Dilla MPC drag' },
      { id: 'hiphop-lofi', note: 'Swung bedroom lo-fi hip-hop' },
    ],
  },
];

export function lineagesForPattern(patternId: string): RhythmLineage[] {
  return RHYTHM_LINEAGES.filter((l) => l.chain.some((n) => n.id === patternId));
}
