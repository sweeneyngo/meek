/** The page on a narrow screen, one pane at a time: where you are, how you get from there to every other place, and what can be done there. */
import { type Ref, computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { Adding, AddingState } from './adding'
import { BLOCKS } from './blocks'
import { UNITS } from './desk'
import { IN_DAW, type Layouts, type LittlePane, isLittle, isMixed } from './layouts'
import type { Finishing } from './finishing'
import type { Line } from './line'
import type { BlockAction } from './parts/BlockInfo.vue'
import type { PathItem } from './parts/Path.vue'
import type { Rack } from './rack'
import type { Opened } from './racks'
import type { View } from './session'
import { HOME, createTrail } from './trail'
import type { Unit } from './types'

/** Everything that can have the middle of the screen. */
export type At = LittlePane | Adding

/** The three ways to see the whole mix, by what they are called there. */
export const MIX = new Map<string, LittlePane>([['chain', 'chain'], ['readings', 'against the original'], ['in your DAW', IN_DAW]])
const isMix = (at: At) => [...MIX.values()].some((one) => one === at)

/** These lie over the rest. They have a cross, and going on from one closes it. */
const OVER: Partial<Record<At, string>> = { song: 'song', look: 'look', songs: 'songs', new: 'new song' }
const isAt = (spot: string): spot is At => isLittle(spot) || ['songs', 'new', 'vocal', 'finished'].includes(spot)
const isAdding = (spot: string): spot is Adding => isAt(spot) && !isLittle(spot)

const unitOf = (spot: string): Unit | undefined => UNITS.find((one) => BLOCKS[one].name === spot)
const isOfSong = (spot: string) => unitOf(spot) !== undefined || isMixed(spot) || spot === 'finished'

type Given = {
  isNarrow: Readonly<Ref<boolean>>
  view: Readonly<Ref<View>>
  selected: Readonly<Ref<string | null>>
  layouts: Layouts
  adding: Pick<AddingState, 'shown' | 'open' | 'close' | 'isForm' | 'tray' | 'name'>
  opened: Readonly<Ref<Opened>>
  finishing: Pick<Finishing, 'hasPane' | 'isThere' | 'isComing' | 'first' | 'word' | 'text'>
  line: Pick<Line, 'typed' | 'said' | 'open' | 'close' | 'act'>
  /** Where to read what meek is, for someone who only has the demo. */
  about: (() => void) | null
}

/** Where you are, and the way back. A block is a place by its name. */
function createPlaces({ isNarrow, view, layouts, adding, opened, finishing }: Given, isOpen: Ref<boolean>, shut: () => void) {
  const rack = () => (opened.value.kind === 'ready' ? opened.value.rack : null)
  const at = computed<At>(() => adding.shown.value ?? (rack() === null && isMixed(layouts.little.value) ? HOME : layouts.little.value))
  /** A block, the readings or the finished song of a song that still opens. Until it has them, its chain says what meek is at. */
  const awaited = ref<string | null>(null)
  const isOpening = () => view.value.kind === 'loading' || opened.value.kind === 'opening' || finishing.isComing.value
  const spot = computed(() => {
    const open = rack()?.open.value
    if (adding.shown.value === null && awaited.value !== null) return awaited.value
    return at.value === 'block' && open ? BLOCKS[open].name : at.value
  })

  /** While a song opens, nobody knows yet which blocks it has and whether it was finished, so they count. */
  const isThere = (one: string) => (one === 'finished' ? finishing.hasPane.value || isOpening() : !isOfSong(one) || (rack()?.units.some((unit) => isMixed(one) || unit === unitOf(one)) ?? isOpening()))
  /** Opens a block, or a pane by its name. */
  function show(to: string) {
    const unit = unitOf(to)
    if (unit) rack()?.show(unit)
    if (unit) return 'block'
    return isLittle(to) ? to : HOME
  }
  /** Whether it is only there once its song is. */
  const isAhead = (to: string, isNext: boolean) => (to === 'finished' ? isNext || (isOpening() && !finishing.hasPane.value) : isOfSong(to) && (isNext || rack() === null))
  function goTo(to: string, isNext: boolean) {
    const waits = isAhead(to, isNext)
    if (isAdding(to) && isThere(to) && !waits) {
      adding.open(to)
      return
    }
    layouts.goTo(waits ? HOME : show(to))
    awaited.value = waits ? to : null
  }
  // Whatever pane is asked for has the screen, and once a vocal is in, its chain is what there is to see.
  watch(
    layouts.asks,
    () => {
      awaited.value = null
      if (isNarrow.value) adding.close()
    },
    { flush: 'sync' },
  )
  watch([opened, view, finishing.isComing], () => {
    const to = awaited.value
    if (to === null || isOpening()) return
    awaited.value = null
    if (rack() === null || !isThere(to)) return
    if (!isAdding(to)) layouts.open.value = show(to)
    else if (adding.shown.value !== to) adding.open(to)
  })
  watch(adding.shown, (now) => isNarrow.value && now === 'vocal' && (layouts.open.value = HOME), { flush: 'sync' })
  // The blocks of another take are other blocks.
  watch(opened, () => isNarrow.value && rack() === null && isMixed(layouts.little.value) && (layouts.open.value = HOME), { flush: 'sync' })

  /** While the list of songs is on its way, there is no first place yet. */
  const hasBegun = ref(false)
  watch(view, ({ kind }) => (hasBegun.value ||= kind !== 'loading'), { immediate: true })
  const trail = createTrail({
    isOn: computed(() => isNarrow.value && hasBegun.value), spot, isOpen, shut, goTo, isOfSong, isThere,
    isOver: (one) => isAt(one) && one in OVER,
    isAgain: isNarrow.value,
  }, window)
  onBeforeUnmount(trail.end)
  /** Whether there is somewhere to go once the song is open. The finished song opens by itself. */
  const isGoing = () => awaited.value !== null && awaited.value !== 'finished'
  return { at, isGoing, close: trail.close }
}

/** What was typed or picked from the list gets its whole answer, and so does what was refused, until the next press. */
function createAnswer({ said, typed }: Given['line']) {
  const isAsked = ref(false)
  const heard = shallowRef(said.value)
  watch(typed, (now) => now !== null && (isAsked.value = true))
  return {
    isAnswer: computed(() => said.value !== heard.value && (isAsked.value || said.value.isWrong)),
    ask: () => (isAsked.value = true),
    hush() {
      isAsked.value = false
      heard.value = said.value
    },
  }
}

/** The part of the window above the keyboard. A phone may lay that over the page, and move the page up behind it. */
function useWindow() {
  const room = ref<Record<'height' | '--room' | 'top', string> | undefined>()
  const eye = window.visualViewport
  const look = () => (room.value = !eye || eye.scale > 1 ? undefined : { height: `${eye.height}px`, '--room': `${eye.height}px`, top: `${eye.offsetTop}px` })
  onMounted(() => {
    eye?.addEventListener('resize', look)
    eye?.addEventListener('scroll', look)
  })
  onBeforeUnmount(() => {
    eye?.removeEventListener('resize', look)
    eye?.removeEventListener('scroll', look)
  })
  return room
}

/** What can be done with what is on the screen, the main thing first. It ends with what the last line is for, which a low screen has no room for. */
function listOf({ opened, line: { act, open }, about, finishing }: Given, at: At): BlockAction[] {
  const does = (name: string, verb: string, value?: string): BlockAction => ({ name, onPick: () => act(verb, value) })
  const rack = opened.value.kind === 'ready' ? opened.value.rack : null
  /** Beside the title there is room for one of the two. */
  function other({ matching }: Rack): BlockAction[] {
    if (!finishing.isThere.value) return []
    const [{ value: word }, { value: text }] = [finishing.word, finishing.text]
    return [{ ...(finishing.first.value === 'match' ? does(text, word) : does(matching.value ? 'stop' : 'match', 'match')), isMain: true }]
  }
  function ofBlock(now: Rack): BlockAction[] {
    const { name } = BLOCKS[now.open.value]
    const isOwn = now.matching.value?.only === now.open.value
    // Two that say stop would do the same.
    const all = other(now).filter((one) => !isOwn || one.name !== 'stop').map((one) => ({ ...one, isMain: false }))
    return [{ ...does(isOwn ? 'stop' : `match ${name}`, 'match', name), isMain: true }, ...all]
  }
  const ofSong = () => [
    ...(rack ? other(rack) : []),
    ...(finishing.hasPane.value && at !== 'finished' ? [does('finished', 'finished')] : []),
    does('songs', 'songs'),
    does('look', 'show', 'look'),
    ...(about ? [{ name: 'get meek', onPick: about }] : []),
  ]
  const own = rack && at === 'block' ? ofBlock(rack) : ofSong()
  return [...own, ...(rack ? [does('undo', 'undo'), does('redo', 'redo'), does('reset', 'reset')] : []), { name: 'type a command', onPick: () => open() }]
}

export function createPhone(given: Given) {
  const { view, selected, opened, line } = given
  const isListed = ref(false)
  const isOpen = computed(() => isListed.value || line.typed.value !== null)
  function shut() {
    isListed.value = false
    line.close()
  }
  const { at, isGoing, close } = createPlaces(given, isOpen, shut)
  const rack = computed(() => (opened.value.kind === 'ready' ? opened.value.rack : null))
  const unit = computed(() => (at.value === 'block' && rack.value ? rack.value.open.value : null))
  /** A new song is called as its file is, as soon as that is there. */
  function titleOfNew() {
    const { isForm, tray, name } = given.adding
    if (!isForm.value) return name.value
    return tray.title.value || (view.value.kind === 'empty' ? 'meek' : 'new song')
  }
  const title = computed(() => {
    if (unit.value) return BLOCKS[unit.value].name
    if (at.value === 'new') return titleOfNew()
    return OVER[at.value] ?? (at.value === 'vocal' ? 'vocal' : (selected.value ?? 'meek'))
  })

  const top = computed(() => {
    const isClosable = at.value in OVER
    return {
      title: title.value,
      // With no song yet, a new one is all there is.
      isClosable: isClosable && view.value.kind !== 'empty',
      items: isClosable ? [] : listOf(given, at.value),
      ...(unit.value && rack.value ? { word: rack.value.out.value.has(unit.value) ? 'off' : rack.value.words.value[unit.value].word.toLowerCase(), isOn: !rack.value.out.value.has(unit.value) } : {}),
    }
  })
  /** The chain as places to go. Before there is a vocal, its blocks wait for one. */
  const path = computed(() => {
    const blocks: PathItem[] = (rack.value?.units ?? UNITS).map((one) => ({ name: BLOCKS[one].name, isOn: rack.value?.out.value.has(one) !== true, waits: rack.value === null }))
    const here = isMix(at.value) ? 'mix' : undefined
    return { items: [{ name: 'vocal' }, ...blocks, { name: 'mix' }], modelValue: unit.value || at.value === 'vocal' ? title.value : here }
  })
  function follow(name: string) {
    if (name === 'mix') line.act('show', HOME)
    else line.act(name)
  }
  return { at, isGoing, close, isListed, top, path, follow, room: useWindow(), ...createAnswer(line) }
}
