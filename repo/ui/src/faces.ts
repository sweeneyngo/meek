import type { Unit } from './types'

/** Each unit's name and the colours of its faceplate. */
export const FACES: Record<Unit, { name: string; face: string; ink: string; pin: string }> = {
  eq: { name: 'EQ', face: '#27489B', ink: '#F2F0E8', pin: '#27489B' },
  comp: { name: 'Compressor', face: '#D9DDD6', ink: '#15171A', pin: '#4B5457' },
  room: { name: 'Reverb', face: '#1C6450', ink: '#F2F0E8', pin: '#1C6450' },
  delay: { name: 'Delay', face: '#50407A', ink: '#F2F0E8', pin: '#50407A' },
  level: { name: 'Level', face: '#7C2A2C', ink: '#F2F0E8', pin: '#7C2A2C' },
}
