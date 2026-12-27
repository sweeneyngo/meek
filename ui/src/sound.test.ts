import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeBuffer, FakeContext, heard, installAudio, starts } from './fake-audio'
import { fakeBrain } from './fake-brain'
import { type Deferred, deferred, song, tick } from './fixtures'
import { createRacks } from './racks'
import { createSound, moved } from './sound'

let card: ReturnType<typeof installAudio>

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval'] })
  card = installAudio(60)
})
afterEach(() => vi.unstubAllGlobals())

async function playing() {
  const sound = createSound()
  sound.load(song('A'))
  await sound.play()
  return sound
}

describe('sound', () => {
  it('says which file is gone, before anyone presses play', () => {
    const { audio } = song('A')
    const gone = { available: false, offset: 0 }
    expect(moved(song('A'))).toBeNull()
    expect(moved(song('A', { audio: { ...audio, vocal: gone }, check: null })), 'a song without your vocal still plays').toBeNull()
    expect(moved(song('A', { audio: { ...audio, vocal: gone } }))).toMatch(/^Your vocal can't be played/)
    expect(moved(song('A', { audio: { ...audio, inst: gone } }))).toMatch(/^The off-vocal can't be played/)
  })

  it('plays your vocal over the music, or the original, from the same moment', async () => {
    const sound = await playing()
    expect(heard(card.context())).toEqual(['inst', 'vocal'])
    card.run(3.06)
    sound.hear('original')
    expect(heard(card.context())).toEqual(['original'])
    expect(sound.time.value).toBeCloseTo(3)
    expect(starts(card.context(), 'original'), 'switching must not start anything again').toEqual([0])
  })

  it('plays either voice on its own, and only then reads the original one', async () => {
    const sound = await playing()
    expect(starts(card.context(), 'voice')).toEqual([])
    card.run(2.06)
    sound.solo(true)
    expect(heard(card.context())).toEqual(['vocal'])
    card.hide(3)
    await tick()
    sound.hear('original')
    expect(heard(card.context())).toEqual(['voice'])
    expect(starts(card.context(), 'voice')[0], 'where the song has got to').toBeCloseTo(5)
  })

  it('plays the finished song in the place of your vocal and the music, from the same moment, for as long as it fits', async () => {
    const sound = await playing()
    const file = new FakeBuffer({ length: 60 * 48000, numberOfChannels: 2, sampleRate: 48000 }, 'finished')
    // @ts-expect-error A fake file.
    const finish = (isFitting: boolean) => sound.finished(isFitting ? file : null)
    card.run(3.06)
    finish(true)
    expect([heard(card.context()), starts(card.context(), 'inst')], 'nothing starts anew').toEqual([['finished'], [0]])
    expect(starts(card.context(), 'finished')[0]).toBeCloseTo(3, 1)
    sound.solo(true)
    expect(heard(card.context()), 'your voice alone is not in the file').toEqual(['vocal'])
    sound.solo(false)
    sound.hear('original')
    expect(heard(card.context())).toEqual(['original'])
    sound.hear('you')
    finish(false)
    expect(heard(card.context())).toEqual(['inst', 'vocal'])
    finish(true)
    sound.seek(20)
    expect([heard(card.context()), starts(card.context(), 'finished').at(-1)]).toEqual([['finished'], 20])
    // @ts-expect-error A fake file.
    sound.finished(new FakeBuffer({ length: 60 * 48000, numberOfChannels: 2, sampleRate: 48000 }, 'finished 2'))
    expect(heard(card.context()), 'the one before it is over').toEqual(['finished 2'])
    sound.load(song('B'))
    await sound.play()
    expect(heard(card.context()), 'another song has none').toEqual(['inst', 'vocal'])
  })

  it('plays your vocal anew from the same moment once meek has listened to it again', async () => {
    let isAgain = false
    card = installAudio(60, async (url) => `${url.replace(/^.*audio\/(\w+).*$/, '$1')}${isAgain ? ' again' : ''}`)
    const sound = await playing()
    card.run(3.06)
    isAgain = true
    await sound.renew(song('A'))
    expect(heard(card.context())).toEqual(['inst', 'vocal again'])
    expect(starts(card.context(), 'vocal again')[0]).toBeCloseTo(3, 1)
  })

  it('starts once the song has been read, if you press play too early', async () => {
    const files: Deferred<string>[] = []
    card = installAudio(60, () => {
      const file = deferred<string>()
      files.push(file)
      return file.promise
    })
    const sound = createSound()
    sound.load(song('A'))
    const started = sound.play()
    await tick()
    expect(sound.playing.value).toBe(true)
    expect(heard(card.context())).toEqual([])
    files.forEach((f, i) => f.resolve(['original', 'inst', 'vocal'][i] ?? ''))
    await started
    expect(heard(card.context())).toEqual(['inst', 'vocal'])
  })

  it('asks for the sound after the numbers that the words are made from, unless you press play first', async () => {
    let asked = 0
    card = installAudio(60, async () => `${++asked}`)
    const sound = createSound()
    const numbers: Deferred<ArrayBuffer>[] = []
    const rigOf = () => {
      numbers.push(deferred<ArrayBuffer>())
      return numbers.at(-1)?.promise ?? Promise.reject(new Error('none'))
    }
    const { load } = createRacks(rigOf, sound, () => fakeBrain().brain)
    /** As the page does it, and how many files of sound have been asked for after that. */
    const open = async (one = song('A')) => {
      sound.load(one, load(one))
      await tick()
      return asked
    }
    const after = async (then: () => unknown) => {
      then()
      await tick()
      return asked
    }
    expect(await open(), 'the numbers have the line to themselves').toBe(0)
    expect(await after(() => numbers[0]?.resolve(new ArrayBuffer(0)))).toBe(3)
    await open()
    expect(await after(() => void sound.play()), 'you are waiting for it').toBe(6)
    await open()
    expect(await after(() => numbers[2]?.reject(new Error('broken'))), 'numbers that never come hold nothing back').toBe(9)
    await open()
    expect(await open(song('B', { rig: false })), 'without a vocal there are no numbers').toBe(12)
    expect(await after(() => numbers[3]?.resolve(new ArrayBuffer(0))), 'the sound of a song you have left is never asked for').toBe(12)
  })

  it('stays quiet if you pause before the sound starts', async () => {
    const sound = createSound()
    sound.load(song('A'))
    const started = sound.play()
    sound.pause()
    await started
    expect(sound.playing.value).toBe(false)
    expect(heard(card.context())).toEqual([])
  })

  it('stops the old song the moment another one is picked, and never plays its files', async () => {
    const files: { url: string; file: Deferred<string> }[] = []
    card = installAudio(60, (url) => {
      const file = deferred<string>()
      files.push({ url, file })
      return file.promise
    })
    const sound = createSound()
    sound.load(song('A'))
    const started = sound.play()
    sound.load(song('B'))
    expect(sound.playing.value).toBe(false)
    files.filter((f) => f.url.includes('/A/')).forEach((f) => f.file.resolve('old'))
    await tick()
    expect(sound.loading.value, 'B is still being read').toBe(true)
    files.filter((f) => f.url.includes('/B/')).forEach((f) => f.file.resolve('new'))
    await started
    expect(heard(card.context())).toEqual([])
    await sound.play()
    expect(heard(card.context())).toEqual(['new', 'new'])
  })

  it('stops when the song is taken away', async () => {
    const sound = await playing()
    sound.load(null)
    expect(heard(card.context())).toEqual([])
    await sound.play()
    expect(sound.playing.value).toBe(false)
  })

  it('goes round a part of the song until you go somewhere else', async () => {
    const sound = await playing()
    sound.repeat([10, 14])
    expect(sound.time.value).toBe(10)
    card.run(4.06 + 1.5)
    expect(sound.time.value).toBeCloseTo(11.5)
    sound.seek(13)
    expect(sound.loop.value).toEqual([10, 14])
    sound.seek(20)
    expect(sound.loop.value).toBe(null)
    card.run(1.06)
    expect(sound.time.value).toBeCloseTo(21)
  })

  it('follows the song once per frame, however often you jump about in it', async () => {
    const sound = await playing()
    for (const t of [5, 10, 15, 20]) sound.seek(t)
    expect(card.waiting()).toBe(1)
    card.run(1.06)
    expect(card.waiting()).toBe(1)
    expect(sound.time.value).toBeCloseTo(21)
    sound.pause()
    expect(card.waiting()).toBe(0)
  })

  it('stops at the end and goes back to the start', async () => {
    const sound = await playing()
    sound.seek(59)
    card.run(2)
    expect(sound.playing.value).toBe(false)
    expect(sound.time.value).toBe(0)
  })

  it.each([
    ['is gone', ''],
    ['is not sound', 'not sound'],
  ])('says what to do when a file %s', async (_, file) => {
    card = installAudio(60, async (url) => (url.includes('vocal') ? file : 'fine'))
    const sound = createSound()
    sound.load(song('A'))
    await sound.play()
    expect(sound.playing.value).toBe(false)
    expect(sound.error.value).toBe("Your vocal can't be played. Drop a new render.")
    expect(sound.loading.value).toBe(false)
    await sound.play()
    expect(sound.playing.value, 'there is nothing to play').toBe(false)
  })

  it('wakes the sound card only when you press play', async () => {
    const sound = createSound()
    sound.load(song('A'))
    await tick()
    expect(FakeContext.all).toEqual([])
    await sound.play()
    expect(FakeContext.all.length).toBe(1)
  })
})
