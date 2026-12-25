/** The way back on a phone. Every place you go to is a step in the browser's history, and so is an open list, so the phone's own way back goes through them. */
import { type Ref, watch } from 'vue'

/** The place everything is reached from. It is always there. */
export const HOME = 'chain'

/** What the browser keeps with a step: how far in it is, the place, the place it was reached from, and whether it only stands for an open list. */
type Step = { n: number; spot: string; from: string; isList: boolean }
const written = ({ n, spot, from, isList }: Step) => [n, spot, from, isList ? 'list' : 'place'].join(';')
function read(kept: unknown): Step | null {
  const [, n, spot, from, what] = (typeof kept === 'string' && /^(\d+);(.*);(.*);(list|place)$/.exec(kept)) || []
  return n === undefined || spot === undefined || from === undefined ? null : { n: Number(n), spot, from, isList: what === 'list' }
}

/** The places there are. */
type Places = {
  /** The one you are at. */
  spot: Readonly<Ref<string>>
  /** `isNext` is for one in the song that is about to open. */
  goTo: (spot: string, isNext: boolean) => void
  /** Whether one can still be gone to. */
  isThere: (spot: string) => boolean
  /** It lies over the rest, and is closed once you go on from it. */
  isOver: (spot: string) => boolean
  /** Another song has one of its own, or none. */
  isOfSong: (spot: string) => boolean
}
type Given = Places & {
  /** Only a narrow screen has a way back. */
  isOn: Readonly<Ref<boolean>>
  /** Whether a list or the line lies open over the place, and what closes that. */
  isOpen: Readonly<Ref<boolean>>
  shut: () => void
  /** The page began on a narrow screen, so a step that is there already is where a reload left off. */
  isAgain: boolean
}
type Listens = (name: 'popstate', heard: () => void) => void
/** What it needs of a window. */
type Browser = { history: Pick<History, 'state' | 'pushState' | 'replaceState' | 'back' | 'go'>; location: Pick<Location, 'hash'>; addEventListener: Listens; removeEventListener: Listens }

/** The browser's history, a step at a time. */
function stepsOf({ history, location }: Browser) {
  /** How far in the browser was last. */
  let at = 0
  /** The address of the song you saw last. The browser goes to the one before by itself, and only then is that song opened. */
  let address = location.hash
  return {
    now: () => read(history.state),
    note(step: Step) {
      at = step.n
      history.replaceState(written(step), '')
    },
    add(step: Omit<Step, 'n'>) {
      at += 1
      history.pushState(written({ n: at, ...step }), '')
    },
    /** The step after the last one, for one that the browser made by itself. */
    next: () => at + 1,
    /** Notes where the browser is now, and answers whether it went back to get there. */
    arrive({ n }: Step): boolean {
      const isBack = n < at
      at = n
      return isBack
    },
    isOtherSong: () => address !== location.hash,
    see: () => void (address = location.hash),
    back: () => history.back(),
    toFirst: () => history.go(-at),
  }
}
type Steps = ReturnType<typeof stepsOf>

/** What becomes of a step that someone goes back to, or on to again. */
function meaningOf({ spot, isThere, isOver }: Places, steps: Steps) {
  const isClosed = ({ spot: to }: Step) => isOver(to) && !isOver(spot.value)
  /** Going back goes past what was closed, what is gone, and what would change nothing. */
  const isPassed = (step: Step) => step.isList || isClosed(step) || (!steps.isOtherSong() && (step.spot === spot.value || !isThere(step.spot)))
  /** What another song has is only known once it is open. */
  const placeIn = (step: Step) => (steps.isOtherSong() || isThere(step.spot) ? step.spot : HOME)
  return { isPassed, placeIn }
}

/** Keeps the browser's history at where you are. What it answers with has to be done after someone went back. */
function follower({ isOn, spot, isOpen, goTo, isOver, isOfSong }: Given, steps: Steps) {
  /** The browser is on its way back to where you are already. */
  let isMoving = false
  function goBack() {
    isMoving = true
    steps.back()
  }
  /** Another song in the address is a step that the browser made. Nothing of the one before is open in it. */
  function adopt(): Step {
    const step = { n: steps.next(), spot: isOfSong(spot.value) ? HOME : spot.value, from: spot.value, isList: false }
    steps.see()
    steps.note(step)
    if (step.spot !== spot.value) goTo(step.spot, false)
    return step
  }
  /** Whether you are back where a step was taken from, so that the step is to be taken back too. */
  const isUndone = ({ spot: was, from, isList }: Step) => (isList ? !isOpen.value && spot.value === was : isOver(was) && spot.value !== was && spot.value === from)
  /** A list or something that lay over the rest is no step of its own any more once you go on from it. */
  const isLeft = ({ spot: was, isList }: Step) => isList || (isOver(was) && !isOver(spot.value))

  function goOn(step: Step) {
    const to = spot.value
    if (to === step.spot) return
    if (isLeft(step)) steps.note({ n: step.n, spot: to, from: step.isList ? step.spot : step.from, isList: false })
    else steps.add({ spot: to, from: step.spot, isList: false })
  }
  function settle() {
    if (!isOn.value || isMoving) return
    const step = steps.now() ?? adopt()
    if (isUndone(step)) {
      goBack()
      return
    }
    goOn(step)
    if (isOpen.value && steps.now()?.isList !== true) steps.add({ spot: spot.value, from: spot.value, isList: true })
  }
  /** Whether the browser is there now by itself, and nobody has to be taken anywhere. */
  function hasLanded(): boolean {
    const was = isMoving
    isMoving = false
    return was
  }
  return { settle, goBack, hasLanded }
}

/** On a wide screen all the places are one page, so the way back goes past them at once. */
function skip(steps: Steps, { n }: Step, isBack: boolean) {
  if (!isBack) return
  if (n > 0) steps.toFirst()
  else if (steps.isOtherSong()) steps.see()
  else steps.back()
}

export function createTrail(given: Given, browser: Browser) {
  const { isOn, spot, isOpen, shut, goTo, isThere } = given
  let { isAgain } = given
  const steps = stepsOf(browser)
  const { isPassed, placeIn } = meaningOf(given, steps)
  const { settle, goBack, hasLanded } = follower(given, steps)

  /** Someone went back, or on again. */
  function arrive(step: Step, isBack: boolean) {
    if (isBack && isPassed(step)) {
      // From the first one this leaves meek. Where there is nothing before it, you stay where you are.
      if (step.n === 0) steps.note({ ...step, spot: spot.value })
      steps.back()
      return
    }
    if (step.isList) {
      goBack()
      return
    }
    const [to, isNext] = [placeIn(step), steps.isOtherSong()]
    steps.see()
    steps.note({ ...step, spot: to })
    goTo(to, isNext)
  }
  function moved() {
    const step = steps.now()
    if (step === null) {
      if (isOn.value) settle()
      else steps.see()
      return
    }
    const isBack = steps.arrive(step)
    if (!isOn.value) skip(steps, step, isBack)
    else if (hasLanded()) settle()
    else if (isOpen.value) shut()
    else arrive(step, isBack)
  }

  /** A phone reloads a page by itself, and then you are where you were. A tablet that was turned shows what it showed before. */
  function begin() {
    if (!isOn.value) return
    hasLanded()
    steps.see()
    const was = steps.now()
    if (was && isAgain) goTo(was.spot, false)
    isAgain = false
    steps.note({ n: 0, from: spot.value, isList: false, ...was, spot: spot.value })
    settle()
  }
  watch(isOn, begin, { immediate: true })
  watch([spot, isOpen], settle)
  browser.addEventListener('popstate', moved)

  /** The cross of what lies over the rest. You are back at once, and the browser follows: it takes a moment, and the next press may come before. */
  function close() {
    const step = steps.now()
    const isFrom = step !== null && step.from !== spot.value && isThere(step.from)
    goTo(isFrom ? step.from : HOME, false)
  }
  return {
    close,
    end: () => browser.removeEventListener('popstate', moved),
  }
}
