import { expect, it } from 'vitest'
import type { Played } from './brain'
import { BYPASS } from './desk'
import { GOAL, fakeBrain, measured, played, settle } from './fake-brain'
import { type Deferred, deferred, song } from './fixtures'
import { createRacks } from './racks'
import type { Settings } from './types'

it('another song has a way back of its own, and the one before stays silent', async () => {
  const sent: Settings[] = []
  const late: Deferred<Played>[] = []
  let isSlow = false
  const play = async (s: Settings) => {
    if (!isSlow) return played(measured(s))
    late.push(deferred<Played>())
    return late.at(-1)?.promise ?? played(measured(s))
  }
  const rooms: string[] = []
  const { opened, load } = createRacks(async () => new ArrayBuffer(0), { set: (s) => sent.push(s), curve: () => undefined, room: () => rooms.push('room') }, () => fakeBrain({ play }).brain)
  const ready = () => {
    if (opened.value.kind !== 'ready') throw new Error(`it is ${opened.value.kind}`)
    return opened.value
  }
  load(song('A'))
  await settle()
  const first = ready()
  first.undo.begin()
  isSlow = true
  first.rack.turn({ ...first.rack.desk.value, room: { ...first.rack.desk.value.room, send: -10 } }, 'room')
  isSlow = false
  load(song('B'))
  await settle()
  const before = sent.length
  late.forEach((one) => one.resolve(played(measured(GOAL))))
  first.rack.flip('eq')
  await settle()
  expect([sent.length, sent.at(-1), rooms]).toEqual([before, BYPASS, []])
  expect([ready().undo.undo(), first.undo.undo()]).toEqual([false, true])
})

it('the same take opened anew keeps what you turned, and its way back', async () => {
  const { opened, load, again } = createRacks(async () => new ArrayBuffer(0), { set: () => undefined, curve: () => undefined, room: () => undefined }, () => fakeBrain().brain)
  const ready = () => {
    if (opened.value.kind !== 'ready') throw new Error(`it is ${opened.value.kind}`)
    return opened.value
  }
  const send = () => ready().rack.desk.value.room.send
  load(song('A'))
  await settle()
  const [first, before] = [ready().rack, send()]
  ready().undo.begin()
  first.turn({ ...first.desk.value, room: { ...first.desk.value.room, send: -10 } }, 'room')
  again(song('A'))
  await settle()
  expect([ready().rack === first, send()]).toEqual([false, -10])
  expect([ready().undo.undo(), send()]).toEqual([true, before])
})
