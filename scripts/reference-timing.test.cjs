const test = require('node:test')
const assert = require('node:assert/strict')
const {checkTiming} = require('./reference-timing.cjs')

function noise(seed) {
  return () => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return seed / 0x80000000
  }
}

// A gated center signal over independent stereo noise. Positive delay puts
// the backing later in the mix. Local edits fall after the last anchor.
function fixture({rate=48000,lag=0,trim=1,mode,edit=[0,0]}={}) {
  const source = noise(173), lead = noise(229), other = noise(493)
  const backing = new Float64Array(15*rate*2)
  const mix = new Float64Array(backing.length)
  const period = 2*rate/10
  for (let j=0;j<backing.length;j++) {
    backing[j] = mode==='loop' && j>=period ? backing[j-period] : 0.2*source()
  }
  for (let i=0;i<15*rate;i++) {
    const center = mode!=='identical' && i%rate<rate*0.55 ? 0.1*lead() : 0
    const frame = i-lag
    const late = frame>=14.1*rate && frame<14.6*rate
    for (let c=0;c<2;c++) {
      const slip = (mode==='split' && c===1) || (mode==='drift' && i>=10*rate)
      const changed = late && (mode!=='separate' || (c===0 ? frame<14.3*rate : frame>=14.4*rate))
      const shift = slip ? 127 : changed ? edit[c] : 0
      const replacement = mode==='unrelated' || (mode==='weak' && late)
      const bed = replacement ? 0.2*other() : (backing[2*(frame-shift)+c]??0)
      const local = late && mode==='faint' ? 0.35*bed+0.18*other() : bed
      const gain = mode==='gain' && i>=10*rate ? 0.25 : trim
      mix[2*i+c] = gain*(center + (mode==='invert' && c===1 ? -local : local))
    }
  }
  if (mode==='dropout') {
    // The right channel loses its last 120 ms. A shared DC bias must not
    // supply apparent activity or correlation after the signal cuts out.
    for (let j=0;j<mix.length;j++) {
      if (j%2 && j>=mix.length-2*rate*0.12) mix[j]=0
      mix[j]+=0.35
      backing[j]+=0.35
    }
  }
  return checkTiming(mix,backing,rate)
}

function review(result,reason) {
  assert.equal(result.status,'review',reason)
  assert.equal(result.lag_frames,null,reason)
  assert.equal(result.lag_ms,null,reason)
  assert(result.reasons.includes(reason),JSON.stringify(result.reasons))
}

test('timing preserves sign, native frames and the inclusive one-second search limits',()=>{
  for (const [rate,lag,trim] of [[48000,0,1],[48000,37,0.25],[44100,-26460,1],[44100,44100,1],[48000,-48000,1]]) {
    const result = fixture({rate,lag,trim})
    assert.equal(result.status,lag===0?'consistent':'offset',JSON.stringify(result.reasons))
    assert.equal(result.sample_rate,rate)
    assert.equal(result.lag_frames,lag)
    assert(Math.abs(result.lag_ms-lag*1000/rate)<0.001)
    assert.deepEqual(result.intervals,[])
  }
  review(fixture({lag:48001}),'weak_match')
})

test('silence, repetition, weak matches and inconsistent anchors withhold an offset',()=>{
  const silence = new Float64Array(15*48000*2)
  review(checkTiming(silence,silence,48000),'insufficient_activity')
  review(fixture({mode:'identical'}),'identical_audio')
  review(fixture({mode:'identical',lag:37}),'identical_audio')
  const failures = {loop:'ambiguous',unrelated:'weak_match',invert:'polarity',
    split:'channel_disagreement',drift:'drift',gain:'gain_change'}
  for (const [mode,reason] of Object.entries(failures)) review(fixture({mode}),reason)
})

function lateInterval(result,kind) {
  review(result,kind)
  const interval = result.intervals.find(x=>x.kind===kind)
  assert(interval,JSON.stringify(result.intervals))
  const rate = result.sample_rate
  assert(Number.isSafeInteger(interval.start_frame) && Number.isSafeInteger(interval.end_frame))
  // Allow one analysis window of edge uncertainty, on the backing clock.
  assert(Math.abs(interval.start_frame-14.1*rate)<0.1*rate)
  assert(Math.abs(interval.end_frame-14.6*rate)<0.1*rate)
  for (const other of result.intervals) {
    if (other.kind!=='possible_shift') assert(!Object.hasOwn(other,'change_frames'))
  }
  return interval
}

test('a shared late edit reports the local change relative to the original delay',()=>{
  for (const [rate,delta] of [[44100,-5],[48000,37],[48000,1]]) {
    const result = fixture({rate,lag:rate/5,edit:[delta,delta]})
    assert.equal(lateInterval(result,'possible_shift').change_frames,delta)
  }
})

test('a unilateral dropout under shared DC is flagged through the last common frame',()=>{
  const result = fixture({mode:'dropout'})
  review(result,'weak_support')
  const last = result.intervals.at(-1)
  assert.equal(last.kind,'weak_support')
  assert.equal(last.end_frame,15*result.sample_rate)
  assert(!Object.hasOwn(last,'change_frames'))
})

test('unilateral edits, conflicting edits and sustained weak support cannot claim a shift',()=>{
  for (const edit of [[0,37],[-5,37]]) {
    const result = fixture({edit})
    lateInterval(result,'channel_conflict')
    assert(!result.intervals.some(i=>i.kind==='possible_shift'))
  }
  // Equal shifts in the two channels at different times are not confirmation.
  const separate = fixture({mode:'separate',edit:[37,37]})
  review(separate,'channel_conflict')
  assert(separate.intervals.every(i=>i.kind!=='possible_shift' && !Object.hasOwn(i,'change_frames')))
  const faint=fixture({mode:'faint',edit:[37,37]})
  review(faint,'weak_support')
  assert(!faint.intervals.some(i=>i.kind==='possible_shift'))
  const weak = fixture({mode:'weak'})
  lateInterval(weak,'weak_support')
  assert(!weak.intervals.some(i=>i.kind==='possible_shift'))
})

test('reject unsupported formats and flag corrupt samples outside the anchors',()=>{
  const signal = new Float64Array(15*48000*2)
  assert.throws(()=>checkTiming(signal,signal,0))
  assert.throws(()=>checkTiming(signal,signal.subarray(1),48000))
  assert.throws(()=>checkTiming(signal,signal.subarray(2),48000))
  assert.throws(()=>checkTiming(new Float32Array(signal.length),signal,48000))
  signal[0] = NaN
  signal[signal.length-1] = -1
  const result = checkTiming(signal,signal,48000)
  review(result,'non_finite')
  review(result,'clipping')
})
