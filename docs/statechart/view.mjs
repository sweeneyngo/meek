export const title = 'meek page: songs, checks and playback'
export const state = (v) => ({
  Screen: v.shown === 'none' ? (v.selected === 'none' ? 'Nothing picked' : 'Loading') : v.shown === v.selected ? (v.shownVer === v.ver[v.selected] ? "Showing the picked song" : "Showing older data")  : 'Showing another song',
  Check: v.checkFor === 'none' ? 'No check running' : v.checkFor === v.selected ? 'Checking this song' : 'Checking an earlier song',
  Audio: { paused: 'Paused', starting: 'Starting', playing: 'Playing' }[v.ps],
})
const L = {
  YouPickASong: 'you pick a song', TheSongArrives: 'the song loads', YouStartACheck: 'you drop a render and measure',
  TheCheckFinishes: 'the check finishes', YouPressPlay: 'you press play', PlaybackStarts: 'sound starts',
  YouPressPause: 'you press pause', YouSwitchSource: 'you switch original / yours',
}
export const step = (a) => L[a] ?? a
