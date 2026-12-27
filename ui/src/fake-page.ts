import { computed, ref, shallowRef } from 'vue'
import type { Adding, AddingState } from './adding'
import { createTray } from './tray'
import { createFinishing } from './finishing'
import type { api as realApi } from './api'
import { createCare } from './care'
import { commandsOf } from './commands'
import { createDawPage } from './daw-page'
import { song } from './fixtures'
import { createLayouts } from './layouts'
import { createLine } from './line'
import type { Opened } from './racks'
import { createReview } from './review'
import type { View } from './session'
import { createSound } from './sound'
import { createTakes } from './takes'
import type { Bin, SongSummary } from './types'
import { partsOf } from './timeline'

const NAMES = ['Night train', 'スノハレ', 'off']
const night = song('Night train', { sections: [[0, 10, 'Intro', null], [10, 25.2, 'Verse', null], [25.2, 40, 'Chorus', null], [40, 60, 'Chorus', null]] })

/** Nothing here talks to a server. */
const unasked = () => Promise.reject<never>(new Error('no server in this test'))
const nothing = () => undefined

type Given = Parameters<typeof createCare>[0]
/** What meek does about the songs. A test that asks for it puts its own in. */
const meekOf = (): { api: Given['api'] & Pick<typeof realApi, 'finish' | 'finished' | 'saved'>; heardAgain: Parameters<typeof createFinishing>[0]['heardAgain'] } & Pick<Given['session'], 'refreshList' | 'open' | 'retell'> => ({
  api: { song: unasked, rename: unasked, parts: unasked, remove: unasked, restore: unasked, finish: unasked, finished: unasked, saved: unasked },
  refreshList: unasked,
  open: unasked,
  retell: nothing,
  heardAgain: nothing,
})

/** For tests: the page with a song on it, or with whatever else it shows. */
export function page(shown: View = { kind: 'song', song: night }, names: readonly string[] = NAMES, first: string | null = 'Night train', mix: Opened & { demo?: string } = { kind: 'none' }) {
  const [view, selected, went] = [ref(shown), ref(first), ref<string[]>([])]
  const songs = ref<SongSummary[]>(names.map((name) => ({ name, phrases: 1, checked: null, level: null, fixes: null })))
  const look = { theme: ref('signal'), faces: ref('pixel'), dither: ref('bayer'), dots: ref('3'), tried: ref({}) }
  const sound = createSound()
  if (shown.kind === 'song') sound.load(shown.song)
  const parts = computed(() => (view.value.kind === 'song' ? partsOf(view.value.song) : []))
  const goTo = (name: string) => {
    went.value.push(name)
    selected.value = name
  }
  /** As the address does it: a moment later. */
  const goToLater = (name: string) => void setTimeout(goTo, 0, name)
  const opened = shallowRef(mix)
  const daw = createDawPage()
  const layouts = createLayouts(ref(false))
  const review = createReview(opened, computed(() => layouts.panes.value.includes('suggestions')), 0)
  /** Whether the form for a new song is open. */
  const isForm = ref(false)
  const adding = { demo: undefined, shown: ref<Adding | null>(null), open: (what: string) => void went.value.push(what), close: nothing, goBack: nothing, phase: ref<AddingState['phase']['value']>({ kind: 'idle' }), reading: ref(''), noSwap: computed(() => 'not now'), swap: async () => null, isForm: computed(() => isForm.value), isMaking: computed(() => false), doing: shallowRef(null), tray: createTray({ api: { tray: unasked, again: unasked, hold: unasked, say: unasked, leave: unasked, empty: unasked, make: unasked }, songs }), make: async () => null, resume: async () => null, checkNew: async () => undefined, settle: nothing }
  const bin = ref<Bin>({ deleted: [], folder: 'deleted' })
  const meek = meekOf()
  const care = createCare({
    api: meek.api,
    session: { songs, selected, view, checks: ref({}), bin, refreshList: () => meek.refreshList(), open: (name) => meek.open(name), retell: (one) => meek.retell(one) },
    adding,
    sound, listen: nothing, moved: nothing, goTo: goToLater, isMaking: () => finishing.isWaiting.value,
  })
  const takes = createTakes(computed(() => (view.value.kind === 'song' ? view.value.song : null)))
  const saved = ref<string[]>([])
  /** The take whose blocks were there when the page was loaded anew. */
  const blocksOf = ref('')
  /** The takes that were left with something turned. */
  const left = new Set<string>()
  const finishing = createFinishing({
    api: { finish: (name, wanted) => meek.api.finish(name, wanted), finished: (name, id) => meek.api.finished(name, id), saved: (name, which) => meek.api.saved(name, which), song: (name) => meek.api.song(name) },
    heardAgain: (one) => meek.heardAgain(one), retell: (one) => void (view.value = { kind: 'song', song: one }), left, refreshList: () => meek.refreshList(),
    view, opened, adding, review, sound, isBusy: () => line.typed.value !== null, wasAtBlocks: (take) => take === blocksOf.value, tell: (text) => void (line.said.value = { text, isWrong: false }),
    hand: (_, name) => void saved.value.push(name),
    demo: mix.demo,
  })
  const commands = commandsOf({ adding, care, takes, finishing, opened, daw, layouts, review, songs, selected, view, sound, look, parts, goTo })
  const line = createLine(commands, care.stepping(() => (mix.kind === 'ready' ? mix.undo.begin() : () => undefined)))
  function type(text: string) {
    line.open(text)
    line.press({ key: 'Enter', shiftKey: false, repeat: false, isComposing: false, keyCode: 13 })
    return `${line.said.value.isWrong ? '! ' : ''}${line.said.value.text}`
  }
  /** Everything about the page that a command can change. */
  const state = () => ({
    ear: sound.ear.value, alone: sound.alone.value, time: sound.time.value, loop: sound.loop.value, playing: sound.playing.value,
    look: [look.theme.value, look.faces.value, look.dither.value, look.dots.value], tried: look.tried.value, song: selected.value, went: went.value,
  })
  return { commands, line, type, isForm, sound, look, state, went, view, songs, selected, bin, meek, care, adding, takes, daw, layouts, review, finishing, saved, left, blocksOf, opened }
}
