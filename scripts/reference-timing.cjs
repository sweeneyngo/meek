// Local comparison of a released mix and a candidate backing. No audio output.
const {correlator}=require('./timing-correlation.cjs')
const floor=1e-6 // -60 dBFS mean square after removing DC

// Pick the strongest simultaneous stereo backing activity in each third,
// independent of correlation. Do not search for windows that happen to pass.
function anchor(bed,left,right,width) {
  let best=-1,start=left
  for(let a=left;a+width<=right;a+=width/2) {
    let min=Infinity
    for(let ch=0;ch<2;ch++){
      let sum=0,power=0
      for(let i=a;i<a+width;i++){
        const v=bed[2*i+ch]
        sum+=v; power+=v*v
      }
      min=Math.min(min,power-sum*sum/width)
    }
    if(min>best){best=min; start=a}
  }
  return start
}

function rejection(c) {
  if(!c) return 'insufficient_activity'
  if(Math.abs(c.correlation)<0.55) return 'weak_match'
  if(c.correlation<0) return 'polarity'
  if(c.margin<0.10 || c.localMargin<0.0001) return 'ambiguous'
  return null
}

// Slow bass movement can obscure short edits. Check first differences as well.
function differences(s) {
  const d=new Float64Array(s.length)
  for(let i=2;i<s.length;i++) d[i]=s[i]-s[i-2]
  return d
}

function weak(mix,bed,start,width,lag,ch,powerGain) {
  let m=0,b=0,mm=0,bb=0,mb=0,xx=0,yy=0,xy=0
  for(let j=0;j<width;j++) {
    const i=2*(start+j)+ch, k=i+2*lag
    const a=mix[k], v=bed[i]
    m+=a; b+=v; mm+=a*a; bb+=v*v; mb+=a*v
    if(j>0) {
      const x=a-mix[k-2], y=v-bed[i-2]
      xx+=x*x; yy+=y*y; xy+=x*y
    }
  }
  mm=Math.max(0,mm-m*m/width)
  bb=Math.max(0,bb-b*b/width)
  mb-=m*b/width
  const quietMix=mm<width*floor, quietBed=bb*powerGain<width*floor
  if(quietMix || quietBed) return quietMix!==quietBed
  if(bb*powerGain/mm<10**(-12/10)) return true
  return mb<=0.2*Math.sqrt(mm*bb) && xy<=0.2*Math.sqrt(xx*yy)
}

function localChecks(mix,bed,rate,lag,gains) {
  // Median of six gain estimates, converted from dB to a power multiplier.
  // Only screens for the backing being too faint to test.
  gains.sort((a,b)=>a-b)
  const powerGain=10**((gains[2]+gains[3])/20)
  const width=rate*0.06, from=Math.max(-lag,0), end=bed.length/2-Math.max(lag,0)
  const dx=differences(mix), dy=differences(bed)
  // Include one guard sample on either side of the ±2048 frame search.
  const match=correlator(rate,width,2049,1e-9)
  const intervals=[]
  function mark(kind,start,end,change) {
    const last=intervals.at(-1)
    if(last && last.kind===kind && last.end_frame>=start && last.change_frames===change)
      last.end_frame=end
    else intervals.push({kind,start_frame:start,end_frame:end,...(change ? {change_frames:change} : {})})
  }

  // Distribute the spare frames over all hops. The first and last full
  // windows cover the common audio and consecutive starts are ≥50 ms apart.
  const span=end-from-width, steps=Math.floor(span/(rate/20))
  let previous
  for(let j=0;j<=steps;j++) {
    const start=from+Math.round(j*span/steps)
    const channels=[0,1].map(ch=>{
      const m=match(dx,dy,start,ch,lag)
      const shift=m && m.correlation>=0.2 && m.localMargin>=0.001 && Math.abs(m.lagFrames)<=2048 ? m.lagFrames : 0
      // A repeated hint can withhold an offset. Naming a change also
      // requires a distinct peak as strong as the three anchor matches.
      const distinct=shift!==0 && !rejection(m) && m.localMargin>=0.01
      return {shift,distinct,weak:weak(mix,bed,start,width,lag,ch,powerGain)}
    })
    if(previous) {
      const [left,right]=channels.map((c,i)=>c.shift===previous.channels[i].shift ? c.shift : 0)
      // Both channels must agree at the same two window starts. Incidental
      // overlap of adjacent unilateral runs is insufficient.
      if(left && left===right) {
        if(channels.every((c,i)=>c.distinct && previous.channels[i].distinct))
          mark('possible_shift',previous.start,start+width,left)
        else mark('weak_support',previous.start,start+width)
      } else if(left || right) mark('channel_conflict',previous.start,start+width)
      else if(channels.some((c,i)=>c.weak && previous.channels[i].weak))
        mark('weak_support',previous.start,start+width)
    }
    previous={start,channels}
  }
  return intervals
}

function checkTiming(mix,backing,rate) {
  if(![44100,48000].includes(rate) || ![mix,backing].every(s=>
    s instanceof Float64Array && s.length===30*rate))
    throw Error('Expected two 15 s stereo signals at 44100 or 48000 Hz')

  const reasons=new Set(), anchors=[]
  function result(lag=null,intervals=[]) {
    const status=lag===null ? 'review' : lag===0 ? 'consistent' : 'offset'
    const guidance={
      review:intervals.length ? 'Timing withheld. Check the marked intervals against the backing before comparing the releases.' :
        'Timing withheld. Check the source versions and try another passage with a clear backing.',
      consistent:'No offset detected. Verify the attacks by ear on another passage before comparing the releases.',
      offset:'A positive lag means the backing appears later in the mix. Check another passage before making any timing adjustment.'
    }
    return {status,sample_rate:rate,lag_frames:lag,lag_ms:lag===null ? null : Math.round(1e6*lag/rate)/1000,
      reasons:[...reasons],anchors,intervals,guidance:guidance[status],
      limitations:['Times are frames from the start of the selected backing passage, with exclusive ends.',
        'A timing match cannot identify a release, isolate a voice or prove that every moment lines up.']}
  }
  for(let j=0;j<mix.length;j++) {
    if(!Number.isFinite(mix[j]) || !Number.isFinite(backing[j])) reasons.add('non_finite')
    else if(Math.abs(mix[j])>=1 || Math.abs(backing[j])>=1) reasons.add('clipping')
  }
  if(reasons.size) return result()
  const width=rate/2, match=correlator(rate,width)
  const lags=[], gains=[]
  for(const [a,z] of [[1,4.5],[5.5,9.5],[10.5,14]]) {
    const start=anchor(backing,a*rate,z*rate,width)
    const channels=[0,1].map(ch=>match(mix,backing,start,ch))
    const failures=new Set(channels.map(rejection).filter(Boolean))
    if(!failures.size && channels[0].lagFrames!==channels[1].lagFrames)
      failures.add('channel_disagreement')
    for(const reason of failures) reasons.add(reason)
    anchors.push({start_frame:start,end_frame:start+width,reasons:[...failures]})
    if(failures.size) continue
    lags.push(channels[0].lagFrames)
    gains.push(...channels.map(c=>c.gainDb))
  }
  if(new Set(lags).size>1) reasons.add('drift')
  if(gains.length && Math.max(...gains)-Math.min(...gains)>1.5) reasons.add('gain_change')
  if(reasons.size || lags.length!==3) return result()

  // Identical overlap can be an instrumental-only section, even with
  // a delay. It provides no independent comparison for a vocal reference.
  const lag=lags[0]
  const start=2*Math.max(0,-lag), end=backing.length-2*Math.max(lag,0)
  if(backing.subarray(start,end).every((v,j)=>v===mix[start+j+2*lag])) {
    reasons.add('identical_audio')
    return result()
  }
  const intervals=localChecks(mix,backing,rate,lag,gains)
  for(const interval of intervals) reasons.add(interval.kind)
  return result(reasons.size ? null : lag,intervals)
}
module.exports={checkTiming}
