import type { Unit } from './kinds/all'

export type { Unit }

export type Num = number | null
export type Status = 'ok' | 'fix' | 'unknown'

export type Row = {
  key: string
  label: string
  orig: Num
  yours: Num
  house: Num
  diff: Num
  /** How far off still counts as the same. */
  tol: number
  status: Status
  advice: string
}

export type Echo = { ms: number; note: string; level: Num; feedback: Num }
/** `off` is the part of the echo that core hears as off. An older meek doesn't say. */
export type Delay = { orig: Echo | null; yours: Echo | null; off?: 'time' | 'level' | 'feedback' | null; status: Status; advice: string }

export type SectionRow = {
  start: number
  end: number
  name: string
  inst: Num
  orig: Num
  yours: Num
  diff: Num
  status: Status
  advice: string
}

/** A reading that is off in one part of the song only. `fit` comes with a tone, and `delay` with a delay. */
export type Odd = { part: string; key: string; label: string; diff: Num; advice: string; fit?: Fit; delay?: Delay }

export type Band = { kind: 'bell' | 'low shelf' | 'high shelf' | 'low cut' | 'high cut'; freq: number; gain: number; bw: number }
/** A stretch from low to high, and how far yours is over the original there. Without `from` or `to` it has no such end. */
export type Gap = { from: Num; to: Num; db: number }
/**
 * `bands` is what is still missing. `off` is where the take, as it was sung, is further off than voices are, and `left` where the
 * tone still differs once the bands are on. `says` has both in words. An older meek says none of the three.
 */
export type Fit = {
  top_hz: number
  before: number
  after: number
  bands: Band[]
  by_band: [number, number][]
  off?: Gap | null
  left?: Gap | null
  says?: string | null
}
export type Tone = { pitched: boolean; floor_hz: number; fit: Fit | null }
export type Voice = { orig: [Num, Num, Num]; yours: [Num, Num, Num]; semis: Num; highpass: Num; sub_bass: Num }
export type Ride = { start: number; end: number; db: number }
export type Phrase = { start: number; end: number; orig: number; yours: number }

export type Report = {
  lag_ms: number
  corr: Num
  total: number
  missing: [number, number][]
  /** The original was measured by an older meek, so the lines in `missing` still count in it. */
  stale?: boolean
  bleed: number
  level: Num
  interval: [Num, Num]
  dynamics: Row[]
  space: Row[]
  delay: Delay
  house_n: number | null
  sections: SectionRow[]
  /** The furthest off first. An older meek doesn't say. */
  odd?: Odd[]
  tone: Tone
  voice: Voice
  rides: Ride[]
  phrases: Phrase[]
}

export type Comp = { threshold: number; ratio: number }
export type Room = { decay: number; send: number; high_cut: number; low_cut: number; width: number }
export type Repeats = { ms: number; level: number; feedback: number }
/** Volume automation: start and end in seconds, and dB. */
export type Move = [number, number, number]
export type Settings = { eq: Band[]; comp: Comp | null; room: Room | null; delay: Repeats | null; level: number; moves: Move[] }

/** What a block has of its own in one part of the song. The page can't show or play it yet, so it only keeps it, see `ownOf`. `auto` are the knobs that meek gave it unasked. */
export type Own = { part: string; on?: boolean; set: Record<string, unknown>; auto?: string[] }
/** One block as core writes it, a `Block` in `chain.rs`. Core fills in what is missing without a word, so only `own` may be, which most blocks don't have. */
export type CoreBlock = { id: number; on: boolean; lock: boolean; own?: Own[] } & (
  | { kind: 'eq'; set: { bands: Band[] } }
  | { kind: 'comp'; set: Comp }
  | { kind: 'verb'; set: Room }
  | { kind: 'echo'; set: Repeats }
  | { kind: 'fader'; set: { level: number; moves: Move[] } }
)
/** `steps` are EQs and compressors, one after the other. `sends` run beside the voice after them. */
export type CoreChain = { steps: CoreBlock[]; sends: CoreBlock[]; fader: CoreBlock }

export type Source = 'vocal' | 'mix'
export type AudioName = 'original' | 'inst' | 'vocal' | 'voice'
export type AudioInfo = { available: boolean; offset: number }
export type Section = [number, number, string, Num]
/** `looked` is false for a whole mix, and for a take that an older meek heard. The first `finish` of that one listens to it once more. `wrong` is why no song would be made of it. */
export type CheckInfo = { time: string; input: string; source: Source; lag_ms: number; corr: Num; looked?: boolean; wrong?: Doubt | null }

/** What the server can't read: the whole song, or only its last check. `why` names the file. */
export type Damaged = { what: 'song' | 'check'; why: string }

/** One check as it was, held against the original as it is now. */
export type Take = { n: number; time: string; report: Report }

/** A file that isn't what it was given as, in the server's words. Three are about a new song's files, and two about a vocal. `hint` is what might help. */
export type Doubt = { kind: 'swapped' | 'strangers' | 'twins' | 'mixed' | 'nowhere'; why: string; hint?: string | null }

export type Song = {
  name: string
  duration: number
  tempo: Num
  sections: Section[]
  phrases: [number, number, number][]
  /** How loud each is, in dB. An older meek doesn't say it of the off-vocal. */
  envelope: { fps: number; orig: number[]; yours: number[] | null; inst?: number[] }
  /** What you call the files it is made from. Of one that an older meek took in, nobody knows. */
  files?: { original: string | null; inst: string | null; vocal: string | null }
  audio: Record<AudioName, AudioInfo>
  rig: boolean
  check: CheckInfo | null
  report: Report | null
  /** The last checks, oldest first. */
  takes?: Take[]
  /** The takes that became a song, by the time of their check. Their place in here is their number. An older meek has none, and numbers every check. */
  numbered?: string[]
  damaged?: Damaged | null
  /** What is wrong with its original and its off-vocal, until you go on with them. An older meek only says so at `finish`. */
  wrong?: Doubt | null
  /** Its two files are the wrong way round, also once you go on with them. */
  swapped?: boolean
  unheard?: Unheard | null
  /** The song that was finished from this take, or null. Only a meek that can finish songs says either of these two. */
  finished?: Finished | null
  /** How much louder the off-vocal is in the original than in its own file, in dB. Null until a song that an older meek measured is finished. */
  music?: number[] | null
}

/** A line about a finished song, and what to type to see what it is about. */
export type Say = { text: string; line?: string | null }
/** What of the fader is yours. The server leaves that alone, and finds the rest. */
export type YourFader = { level?: number; moves?: Move[] }
/** Whose the blocks are, by their ids: those you set, whether you switched the volume moves off, and those you keep. The server only gives it back. */
export type Mine = { blocks: number[]; moves: boolean; keeps: number[] }
/** What the server finishes a song from. `take` is the time of the check that the page shows. */
export type Wanted = { take: string; chain: CoreChain; yours: YourFader; mine: Mine; anyway: boolean }
/** A finished song, but for its sound. `file` is what to call it, `loud` how it holds up to the original, and `live` what only the file has. An older meek says neither whose its blocks are nor whether it was `saved`. */
export type Finished = { id: string; seconds: number; file: string; loud: string; live: string; chain: CoreChain; says: Say[]; mine?: Mine | null; saved?: boolean }

/** The deleted songs, each with the days it has left, and where they are. */
export type Bin = { deleted: { name: string; days: number; at?: number }[]; folder: string }

/** What the original's files keep from meek, in a few words and in full, as the server says it. */
export type Unheard = { short: string; full: string }

/** `fixes` is how many readings are off. `finished` is the song made of the last check, and `saved` the number of the take that was saved last. An older meek says neither. */
export type SongSummary = {
  name: string
  phrases: number
  checked: string | null
  level: Num
  fixes: number | null
  damaged?: Damaged | null
  wrong?: Doubt | null
  unheard?: Unheard | null
  source?: Source | null
  finished?: { no: number; saved: boolean } | null
  saved?: number | null
}

/** What a file of a new song is: one of the three that a cover needs, the original's voice alone, or your voice and the music in one file. */
export type Is = 'original' | 'off-vocal' | 'you' | 'singer' | 'cover'
/** A file that waits for its song. `is` is null while nobody can tell, and for a file that has no place. `says` is why, `wrong` why no song should be made with it, and `outline` how loud it is. */
export type TrayFile = { n: number; file: string; is: Is | null; by: 'sound' | 'name' | 'you' | null; says: string | null; wrong: string | null; seconds: number | null; outline: number[] | null }
/** The files of a new song, before it has a name. `name` is what it would be called, `taken` a song that is called so already, and `known` the one that was made of these two files. `lag` is where the original starts in its off-vocal, in seconds. */
export type Tray = {
  id: string
  files: TrayFile[]
  says: string
  ask: { text: string; choices: { n: number; is: Is; text: string }[] } | null
  missing: Is[]
  wrong: 'strangers' | 'swapped' | 'twins' | null
  name: string | null
  taken: string | null
  known: string | null
  fps: number
  lag: number | null
}
