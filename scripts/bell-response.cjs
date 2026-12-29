const assert=require('node:assert/strict')

// Use the measured dB response against bypass. No conversion from a knob position.
function score(points,{center,gain,width,low}) {
  assert(Array.isArray(points) && points.length>0,'Missing response')
  assert([center,gain,width,low].every(Number.isFinite) && [2340,375,1000,4500].includes(center) &&
    gain===-1 && width===.25 && low>=-1.5 && low<0,'Invalid plan')
  const sweep=[]
  let maxError=0,minDb=Infinity,maxDb=-Infinity
  for(const p of points) {
    assert(p && [p.hz,p.low,p.narrow,p.both].every(Number.isFinite) && p.hz>0,'Invalid measurement')
    assert(p.hz>=(sweep.at(-1)?.hz??0),'Unordered frequencies')
    assert(Math.max(p.low,p.narrow,p.both)<=.025,'Unexpected boost')
    assert(p.low>=low-.05 && p.narrow>=gain-.05 && p.both>=low+gain-.05,'Excessive cut')
    maxError=Math.max(maxError,Math.abs(p.both-p.low-p.narrow))
    minDb=Math.min(minDb,p.both)
    maxDb=Math.max(maxDb,p.both)
    if(p.hz===350) assert(Math.abs(p.low-low)<=.05,'Low center')
    if(center!==375 && p.hz===350) assert(Math.abs(p.narrow)<=.05,'Narrow bell changed the low center')
    if(p.hz===center) {
      assert(Math.abs(p.narrow-gain)<=.05,'Narrow center')
      // The low bell still reaches the bottom of the detector range.
      if(center!==375) assert(Math.abs(p.low)<=(center===1000 ? .15 : .05),'Low bell changed the high center')
      if(center===375) assert(p.both<=Math.min(gain,low)-.5,'Missing cumulative cut')
    }
    if(p.hz===points[0].hz || p.hz===points.at(-1).hz) assert(Math.abs(p.narrow)<=.05,'Distant response')
    // Check each repeat above, then use one mean per frequency for interpolation.
    if(p.hz!==sweep.at(-1)?.hz) sweep.push({hz:p.hz,narrow:0,count:0})
    const bin=sweep.at(-1)
    bin.narrow+=(p.narrow-bin.narrow)/++bin.count
  }
  assert(maxError<=.025,'Non-additive response')
  const at=sweep.findIndex(p=>p.hz===center)
  assert(at>=0 && sweep.some(p=>p.hz===350),'Missing center')
  const half=sweep[at].narrow/2
  function crossing(step) {
    for(let i=at;sweep[i+step];i+=step) {
      const a=sweep[i],b=sweep[i+step]
      if(b.narrow>=half) return a.hz*(b.hz/a.hz)**((half-a.narrow)/(b.narrow-a.narrow))
    }
    assert.fail('Missing half-gain crossing')
  }
  const l=crossing(-1),r=crossing(1)
  const halfGainOctaves=Math.log2(r/l),halfGainQ=center/(r-l)
  assert(halfGainQ<=8,'Excessive half-gain Q')
  assert(Math.abs(halfGainOctaves-width)<=.04,'Unexpected half-gain width')
  return {l,r,halfGainOctaves,halfGainQ,minDb,maxDb,maxError}
}

module.exports={score}
