// A single reversible post-insert vocal fader audition, separate from the plan.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { spawnSync } = require('node:child_process')
const { isDeepStrictEqual } = require('node:util')

function trialLevel(plan,raw) {
  const delta = Number(raw)
  assert(!plan.neutral && /^[-+]?\d+(?:\.\d{1,2})?$/.test(raw) &&
    Math.abs(delta)>=0.1 && Math.abs(delta)<=1,
    'Use one vocal trial of 0.10 to 1.00 dB in either direction on a non-neutral preview')
  const level = Number((plan.vocal_db+delta).toFixed(2))
  assert(level>=-60 && level<=6 && Math.abs(level-plan.instrumental_db)<=24.001,
    'Vocal trial exceeds the fader or relative level limit')
  return level
}

// A fresh capture records the observation, not a mixer control. Two automated
// reads can finish in the same second. Keep all settings in the comparison.
function checkTrialSnapshot(after,expected,message) {
  if (Object.hasOwn(after,'capture') || Object.hasOwn(expected,'capture')) {
    const ids=[after.capture,expected.capture].map(c=>{
      assert(c && Object.keys(c).length===2 && typeof c.id==='string' &&
        /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(c.id) && /[1-9a-f]/i.test(c.id) &&
        Number.isSafeInteger(c.unix_s) && c.unix_s>0,'Invalid trial capture')
      return c.id.toLowerCase()
    })
    assert(ids[0]!==ids[1],'Reused trial capture')
    expected={...expected,capture:after.capture}
  }
  assert.deepEqual(after,expected,message)
}

function checkTrial(before,after,level) {
  assert(Number.isFinite(after.vocal.db) && Math.abs(after.vocal.db-level)<0.001,
    'Requested vocal fader level did not survive reopening')
  checkTrialSnapshot(after,{...before,vocal:{...before.vocal,db:after.vocal.db}},
    'Additional settings changed in the trial')
}

// Use the PCM ranges already checked by markPrint. Read a block at a time,
// including any room and echo tail. The backing must be bit-identical.
function validateRanges(files) {
  for (const f of files) {
    assert(Number.isSafeInteger(f.offset) && f.offset>=0 && Number.isSafeInteger(f.length) &&
      f.length>0 && f.length%8===0 && Number.isSafeInteger(f.offset+f.length),'Invalid section PCM range')
    assert.equal(f.length,files[0].length,'Unequal print lengths')
  }
}

function eachBlock(files,check) {
  validateRanges(files)
  const {length} = files[0]
  const handles = []
  const buffers = files.map(()=>Buffer.alloc(65536))
  try {
    for (const f of files) handles.push(fs.openSync(f.file,'r'))
    for (let i=0;i<length;i+=buffers[0].length) {
      const n = Math.min(length-i,buffers[0].length)
      for (const [j,f] of files.entries()) {
        assert.equal(fs.readSync(handles[j],buffers[j],0,n,f.offset+i),n)
      }
      check(buffers,i,n)
    }
  } finally {
    for (const fd of handles) fs.closeSync(fd)
  }
}

function checkSamples(before,after,gain,message='Trial backing changed') {
  let error = 0
  eachBlock([before,after],([a,b],i,n)=>{
    if (gain===1) {
      assert(a.subarray(0,n).equals(b.subarray(0,n)),message)
      return
    }
    for (let j=0;j<n;j+=4) {
      const diff = a.readFloatLE(j)*gain-b.readFloatLE(j)
      error = Math.max(error,Math.abs(diff))
    }
    assert(error<=0.00001,'Trial vocal differs from the expected fader move')
  })
  return error
}

const tolerance = 1e-5

function checkSectionSamples(before,after,{start,end,delta,ramp},{up,down}) {
  assert(Number.isSafeInteger(start) && Number.isSafeInteger(end) && start>=0 && end<=before.length/8 &&
    ramp===28800 && end-start>2*ramp && Number.isFinite(delta) && delta!==0 && delta>=-1.5 && delta<=9,
    'Invalid section bounds or gain')
  const gain = 10**(delta/20)
  // Both host tables run forward in time, including for a cut.
  for (const [table,from,to] of [[up,1,gain],[down,gain,1]]) {
    assert(Array.isArray(table) && table.length===121,'Incomplete section ramp')
    for (let i=0;i<table.length;i++) {
      const v = table[i]
      assert(Number.isFinite(v) && v>=Math.min(from,to)-1e-6 && v<=Math.max(from,to)+1e-6 &&
        (!i || (v-table[i-1])*(to-from)>0),'Invalid section ramp')
    }
    assert(Math.abs(table[0]-from)<=1e-6 && Math.abs(table[120]-to)<=1e-6,'Wrong section ramp endpoints')
  }
  function interpolate(table,frame) {
    const i = Math.floor(frame/240)
    return table[i]+(table[i+1]-table[i])*(frame%240)/240
  }
  let error = 0, changed = false
  eachBlock([before,after],([a,b],offset,n)=>{
    for (let j=0;j<n;j+=8) {
      const frame = (offset+j)/8
      if (frame<start || frame>=end) {
        assert(a.readUInt32LE(j)===b.readUInt32LE(j) && a.readUInt32LE(j+4)===b.readUInt32LE(j+4),
          'Vocal changed outside the section')
        assert(Number.isFinite(a.readFloatLE(j)) && Number.isFinite(a.readFloatLE(j+4)),'Invalid vocal sample')
        continue
      }
      const scale = frame<start+ramp ? interpolate(up,frame-start) :
        frame>=end-ramp ? interpolate(down,frame-(end-ramp)) : gain
      for (let k=j;k<j+8;k+=4) {
        const x = a.readFloatLE(k), y = b.readFloatLE(k)
        error = Math.max(error,Math.abs(x*scale-y))
        if (Math.abs(x*scale-x)>tolerance && Math.abs(y-x)>tolerance) changed=true
      }
    }
    assert(error<=tolerance,'Vocal differs from the reopened section envelope')
  })
  assert(changed,'No measurable section change')
  return error
}

// Feed only the signed change in the direct signal through a copy of the returns.
function writeDifference(before,after,file) {
  const {length} = before
  validateRanges([before,after])
  const header = Buffer.alloc(58)
  header.write('RIFF')
  header.writeUInt32LE(length+header.length-8,4)
  header.write('WAVEfmt ',8)
  header.writeUInt32LE(18,16)
  header.writeUInt16LE(3,20) // IEEE float, stereo, 48 kHz
  header.writeUInt16LE(2,22)
  header.writeUInt32LE(48000,24)
  header.writeUInt32LE(48000*8,28)
  header.writeUInt16LE(8,32)
  header.writeUInt16LE(32,34)
  header.write('fact',38)
  header.writeUInt32LE(4,42)
  header.writeUInt32LE(length/8,46)
  header.write('data',50)
  header.writeUInt32LE(length,54)
  let changed = false
  const fd = fs.openSync(file,'wx',0o600)
  try {
    assert.equal(fs.writeSync(fd,header),header.length)
    eachBlock([before,after],([a,b],offset,n)=>{
      for (let j=0;j<n;j+=4) {
        const diff = Math.fround(b.readFloatLE(j)-a.readFloatLE(j))
        assert(Number.isFinite(diff),'Invalid direct change')
        if (Math.abs(diff)>tolerance) changed=true
        b.writeFloatLE(diff,j)
      }
      assert.equal(fs.writeSync(fd,b,0,n,header.length+offset),n)
    })
    assert(changed,'No measurable direct change')
  } catch (error) {
    fs.closeSync(fd)
    fs.unlinkSync(file)
    throw error
  }
  fs.closeSync(fd)
  return {file,offset:header.length,length}
}

function checkWetChange(before,after,expected,{start,end}) {
  assert(Number.isSafeInteger(start) && Number.isSafeInteger(end) && start>=0 &&
    start<end && end<=before.length/8,'Invalid return section')
  let peak_error=0, tail_peak=0, tail_frames=0, changed=false
  eachBlock([before,after,expected],([a,b,prediction],offset,n)=>{
    for (let j=0;j<n;j+=4) {
      const frame = Math.floor((offset+j)/8)
      const diff = b.readFloatLE(j)-a.readFloatLE(j)
      const target = prediction.readFloatLE(j)
      peak_error = Math.max(peak_error,Math.abs(diff-target))
      if (frame<start) {
        assert(a.readUInt32LE(j)===b.readUInt32LE(j),'Wet vocal changed before the section')
      } else if (frame<end) {
        if (Math.abs(diff)>tolerance && Math.abs(target)>tolerance) changed=true
      } else {
        tail_peak = Math.max(tail_peak,Math.abs(diff))
        if (Math.abs(diff)>tolerance) tail_frames=frame-end+1
      }
    }
    assert(peak_error<=tolerance,'Wet vocal change differs from the predicted change')
  })
  assert(changed,'No measurable wet change in the section')
  return {peak_error,tail_peak,tail_frames}
}

// Subtract the muted print to isolate only the selected return, including its tail.
function checkSendSamples(before,after,muted) {
  const step = 10**(-3/20)-1
  let peak_error=0, mono_peak_error=0, change_peak=0, changed=false
  eachBlock([before,after,muted],([a,b,m],offset,n)=>{
    let left = 0
    for (let j=0;j<n;j+=4) {
      const x = a.readFloatLE(j)
      const change = b.readFloatLE(j)-x
      const expected = (x-m.readFloatLE(j))*step
      const error = change-expected
      assert(Number.isFinite(error),'Invalid send sample')
      peak_error = Math.max(peak_error,Math.abs(error))
      if (j%8===0) left=error
      else mono_peak_error = Math.max(mono_peak_error,Math.abs((left+error)/2))
      change_peak = Math.max(change_peak,Math.abs(change))
      if (Math.abs(change)>tolerance && Math.abs(expected)>tolerance) changed=true
    }
    assert(peak_error<=tolerance && mono_peak_error<=tolerance,'Unexpected send change')
  })
  assert(changed,'No measurable send change')
  return {peak_error,mono_peak_error,change_peak}
}

// The direct vocal alone defines the mask. A quiet return still counts, and
// neither the send choice nor a mono fold can change the selected times.
function measureActiveSend(wet,muted,direct) {
  const frames = 4800, blocks = []
  let peak = 0
  // Also check the selected return against the direct vocal alone and against
  // the actual remainder of the wet print (which can include another return).
  function powers() {
    return {direct:0,send:0,pair:0,muted:0,wet:0}
  }
  function add(p,d,r,m) {
    p.direct+=d*d
    p.send+=r*r
    p.pair+=(d+r)**2
    p.muted+=m*m
    p.wet+=(m+r)**2
  }
  let stereo = powers(), mono = powers()
  eachBlock([wet,muted,direct],([w,m,d],offset,n)=>{
    for (let j=0;j<n;j+=8) {
      const dl=d.readFloatLE(j), dr=d.readFloatLE(j+4)
      const ml=m.readFloatLE(j), mr=m.readFloatLE(j+4)
      const rl=w.readFloatLE(j)-ml, rr=w.readFloatLE(j+4)-mr
      assert(Number.isFinite(dl+dr+ml+mr+rl+rr),'Invalid active send sample')
      add(stereo,dl,rl,ml)
      add(stereo,dr,rr,mr)
      add(mono,(dl+dr)/2,(rl+rr)/2,(ml+mr)/2)
      if ((offset+j+8)%(frames*8)===0) {
        peak=Math.max(peak,stereo.direct)
        blocks.push({stereo,mono})
        stereo=powers()
        mono=powers()
      }
    }
  })
  // Same stereo floor, relative gate and cancellation limits as pair-metrics.
  const gate = Math.max(2*frames*1e-6,peak*1e-3)
  const active = blocks.filter(b=>b.stereo.direct>=gate)
  const unavailable = reason=>({median_db:null,reason})
  function summary(mode) {
    if (active.length<5) return unavailable('insufficient_activity')
    const ratios = []
    for (const b of active) {
      const p = b[mode]
      if (mode==='mono' && (2*p.direct<1e-6*b.stereo.direct || 2*p.send<1e-6*b.stereo.send))
        return unavailable('fold_cancellation')
      if (p.pair<0.25*(p.direct+p.send) || p.wet<0.25*(p.muted+p.send))
        return unavailable('cancellation')
      // Preserve zeros in the ordering. A silent central block has no dB value.
      ratios.push(p.send/p.direct)
    }
    ratios.sort((a,b)=>a-b)
    const lo = ratios[Math.floor((ratios.length-1)/2)], hi = ratios[Math.floor(ratios.length/2)]
    if (!lo) return unavailable('silent_return')
    return {median_db:5*(Math.log10(lo)+Math.log10(hi)),reason:null}
  }
  const original = summary('stereo')
  return {block_ms:100,complete_blocks:blocks.length,active_blocks:active.length,
    stereo:original,mono:original.reason ? unavailable(original.reason) : summary('mono')}
}

// Measure the same selected send at both listening cues. Fold each frame before
// squaring so opposite channels can cancel in the mono listening check.
function measureSendCues(before,after,muted,evidence) {
  const files = [before.vocal,muted,before.mix,after.mix,after.vocal]
  validateRanges(files)
  assert(evidence==null || (typeof evidence==='object' && !Array.isArray(evidence)),'Invalid send evidence')
  const results = []
  for (const [cue,frames] of [['room_gap',4800],['echo_entry',3840]]) {
    if (evidence?.[cue]==null) continue
    const {start,end} = evidence[cue]
    assert(Number.isSafeInteger(start) && Number.isSafeInteger(end) && start>=0 &&
      end-start===frames && end<=files[0].length/8,'Invalid send cue')
    const window = files.map(f=>({...f,offset:f.offset+start*8,length:frames*8}))
    const stereo = [0,0,0,0], mono = [0,0,0,0]
    eachBlock(window,(buffers,offset,n)=>{
      function channel(j) {
        const samples = buffers.map(b=>b.readFloatLE(j))
        assert(samples.every(Number.isFinite),'Invalid cue sample')
        const [v,m,a,b] = samples
        return [v-m,a,b,b-a]
      }
      for (let j=0;j<n;j+=8) {
        const left = channel(j), right = channel(j+4)
        for (let i=0;i<stereo.length;i++) {
          stereo[i] += (left[i]**2+right[i]**2)/2
          mono[i] += ((left[i]+right[i])/2)**2
        }
      }
    })
    const db = power=>power===0 ? null : 10*Math.log10(power/frames)
    const summary = ([send,mix,trial,diff])=>({
      return_dbfs:db(send),mix_dbfs:db(mix),mix_change_db:mix && trial ? 10*Math.log10(trial/mix) : null,
      difference_dbfs:db(diff)
    })
    results.push({cue,start_frame:start,end_frame:end,stereo:summary(stereo),mono:summary(mono)})
  }
  return results
}

// The direct print includes the static track fader. Average channel powers
// before converting to dB so that dual mono has the same RMS as either side.
function preFaderRms(energy,frames,vocalDb) {
  return 10*Math.log10(energy/(2*frames))-vocalDb
}

// Look for attenuation on a quiet sound after a louder one. Keep the planned
// cue separate. Direct stems set the time, then read only that part of the mix.
function measureRecovery(directOn,directOff,wetOn,wetOff,mixOn,mixOff,report) {
  const {phrases,rides,vocal_db} = report.plan
  const {leveling_threshold_db:threshold,response} = report.foundation.evidence
  const size = 1920
  validateRanges([directOn,directOff,wetOn,wetOff,mixOn,mixOff])
  assert(Number.isFinite(vocal_db) && Number.isFinite(threshold),'Invalid recovery levels')
  const avoid = [...rides.map(r=>[r.start,r.end]),...response.deess_spans].sort((a,b)=>a[0]-b[0])
  let phrase = 0, skip = 0, prior = null, best = null, drops = 0
  function consider(start,on,off) {
    const end = start+size
    while (phrase<phrases.length && phrases[phrase][1]<=start) phrase++
    while (skip<avoid.length && avoid[skip][1]<=start) skip++
    const range = phrases[phrase]
    const level = preFaderRms(off,size,vocal_db)
    if (!range || start<range[0] || end>range[1] || avoid[skip]?.[0]<end || level<=-60) {
      prior = null
      return
    }
    if (prior?.phrase===phrase && prior.level>threshold && level<threshold && prior.level-level>=6) {
      drops++
      const reduction = on>0 ? 10*Math.log10(off/on) : 0
      if (reduction>(best?.direct_db ?? 0)) best = {start_frame:start,direct_db:reduction}
    }
    prior = {phrase,level}
  }
  // Carry partial 40 ms blocks across file reads.
  let enabled = 0, bypassed = 0, start = 0
  eachBlock([directOn,directOff],([a,b],offset,n)=>{
    for (let i=0;i<n;i+=4) {
      enabled += a.readFloatLE(i)**2
      bypassed += b.readFloatLE(i)**2
      if (offset+i+4===(start+size)*8) {
        assert(Number.isFinite(enabled+bypassed),'Invalid recovery sample')
        consider(start,enabled,bypassed)
        start += size
        enabled = bypassed = 0
      }
    }
  })
  if (!best) return null
  const window = [wetOn,wetOff,mixOn,mixOff].map(f=>({...f,offset:f.offset+best.start_frame*8,length:size*8}))
  const energy = [0,0,0,0]
  eachBlock(window,(buffers,offset,n)=>{
    for (const [j,buf] of buffers.entries()) {
      for (let i=0;i<n;i+=4) energy[j] += buf.readFloatLE(i)**2
    }
  })
  assert(energy.every(Number.isFinite),'Invalid recovery sample')
  const reduction = (a,b)=>a>0 && b>0 ? 10*Math.log10(b/a) : null
  return {...best,eligible_drops:drops,wet_db:reduction(energy[0],energy[1]),mix_db:reduction(energy[2],energy[3])}
}

// The gentle de-esser is blended in at a quarter. One set for sharp S sounds is heard in full.
function deessPoints({deess_spans:spans,deess_cut_db:cut}) {
  const wet = cut>0 ? 1 : 0.25
  return [[0,0],...spans.flatMap(([a,z])=>[[a,0],[a+240,wet],[z-240,wet],[z,0]])]
}

// Only the verified direct bypass can stand in for the compressor input.
// Keep upstream EQ. Exclude rides, active de-essing and unknown later inserts.
function peakSteadyState({plan,foundation},[start,end],energy,measured) {
  const {stages,evidence} = foundation ?? {}
  const {leveling_threshold_db:threshold,response} = evidence ?? {}
  const {leveling_ratio:ratio,deess_spans,leveling_check} = response ?? {}
  if (plan?.clock!==48000 || !Number.isFinite(plan.vocal_db) ||
      leveling_check?.peak?.[0]!==start || leveling_check.peak[1]!==end ||
      !Number.isFinite(threshold) || !Number.isFinite(ratio) || ratio<=1 ||
      !Array.isArray(plan.rides) || plan.rides.some(r=>r.start<end && r.end>start) ||
      !Array.isArray(deess_spans) || deess_spans.some(([a,z])=>a<end && z>start) ||
      !Array.isArray(stages)) return null

  const index = stages.findIndex(s=>s.role==='leveling')
  const stage = stages[index]
  const control = n=>stage.controls.find(c=>c.index===n)?.value
  if (stage?.effect!=='ReaComp' || !Array.isArray(stage.controls) ||
      control(0)!==threshold || control(1)!==ratio || control(15)!==0) return null
  const next = stages[index+1]
  if (next && (index+2!==stages.length || next.role!=='de_essing' || next.effect!=='ReaComp' ||
      !isDeepStrictEqual(next.wet_points,deessPoints(response)))) return null

  const pre_fader_rms_dbfs = preFaderRms(energy,end-start,plan.vocal_db)
  const estimated_reduction_db = Math.max(0,pre_fader_rms_dbfs-threshold)*(1-1/ratio)
  return {pre_fader_rms_dbfs,threshold_dbfs:threshold,ratio,estimated_reduction_db,
    measured_minus_estimated_db:measured-estimated_reduction_db}
}

// A positive reading means the enabled chain was quieter over the stereo window.
function measureLeveling(on,off,{peak,recovery,drop_db},directReport) {
  const valid = range=>Array.isArray(range) && range.length===2 &&
    Number.isSafeInteger(range[0]) && Number.isSafeInteger(range[1]) &&
    range[0]>=0 && range[1]-range[0]===1920 && range[1]<=on.length/8
  assert(valid(peak) && valid(recovery) && peak[1]<=recovery[0] && Number.isFinite(drop_db),
    'Invalid leveling cue')
  const loud = [0,0], soft = [0,0]
  let peak_difference = 0
  eachBlock([on,off],([a,b],offset,n)=>{
    for (let i=0;i<n;i+=4) {
      const frame = Math.floor((offset+i)/8)
      const x = a.readFloatLE(i), y = b.readFloatLE(i)
      peak_difference = Math.max(peak_difference,Math.abs(y-x))
      const energy = frame>=peak[0] && frame<peak[1] ? loud :
        frame>=recovery[0] && frame<recovery[1] ? soft : null
      if (energy) {
        energy[0] += x*x
        energy[1] += y*y
      }
    }
    assert(Number.isFinite(peak_difference),'Invalid leveling sample')
  })
  assert(peak_difference>tolerance,'No measurable leveling change')
  function reduction([enabled,bypassed]) {
    assert(enabled>0 && bypassed>0,'Silent leveling cue')
    return 10*Math.log10(bypassed/enabled)
  }
  const result = {peak_reduction_db:reduction(loud),recovery_reduction_db:reduction(soft),peak_difference}
  if (directReport) result.peak_steady_state = peakSteadyState(directReport,peak,loud[1],result.peak_reduction_db)
  return result
}

// The original observation includes the dry edges. Wet starts one hop in,
// but the end can move earlier by up to 20 ms in 1 ms steps.
function deessPeak(on,off,spans,index,report) {
  const {plan,observations} = report
  if (plan?.clock!==48000 || !plan.vocal || !Array.isArray(observations)) return null
  const [a,z] = spans[index], hop = 480, size = 240
  const cues = observations.filter(c=>c?.kind==='possible_sibilance')
  const matches = cues.filter(c=>c.start===a-hop)
  if (matches.length!==1) return null
  const {start,end} = matches[0], trim = end-hop-z
  const limit = Math.ceil(plan.vocal.frames*48000/plan.vocal.rate)
  if (!Number.isSafeInteger(limit) || start<0 || start%hop || !Number.isSafeInteger(end) || end%hop ||
      end>limit || end>on.length/8 || end-start>28*hop ||
      trim<0 || trim>960 || trim%48 || spans[index-1]?.[1]>start || spans[index+1]?.[0]<end ||
      cues.some(c=>c!==matches[0] && c.start<end && c.end>start)) return null

  // Scan every frame of the bypassed stereo cue. Re-sum the winning
  // interval on both prints so identical samples give exactly zero dB.
  const window = [on,off].map(f=>({...f,offset:f.offset+start*8,length:(end-start)*8}))
  const energy = window.map(()=>new Float64Array(end-start))
  eachBlock(window,(buffers,offset,n)=>{
    for (const [j,b] of buffers.entries()) {
      for (let i=0;i<n;i+=8) energy[j][(offset+i)/8] = b.readFloatLE(i)**2+b.readFloatLE(i+4)**2
    }
  })
  let sum = 0, best = 0, first = 0
  const bypass = energy[1]
  for (let i=0;i<bypass.length;i++) {
    sum += bypass[i]-(i>=size?bypass[i-size]:0)
    if (i>=size-1 && sum>best) {
      best = sum
      first = i+1-size
    }
  }
  const [enabled,bypassed] = energy.map(e=>e.subarray(first,first+size).reduce((s,x)=>s+x,0))
  if (!enabled || !bypassed) return null
  const frame = start+first
  const position = frame+size<=a ? 'before' : frame<a+size ? 'rise' :
    frame>=z ? 'after' : frame+size>z-size ? 'fall' : 'full'
  return {start_frame:frame,position,reduction_db:10*Math.log10(bypassed/enabled)}
}

// A direct, final de-esser must leave the gaps untouched. Post-fader returns
// can carry a change beyond its source event, so measure those gaps separately.
function measureDeess(on,off,spans,direct,report) {
  assert(typeof direct==='boolean' && Array.isArray(spans) && spans.length>0,'Missing de-essing spans or mode')
  let last = -1
  for (const span of spans) {
    assert(Array.isArray(span) && span.length===2 && Number.isSafeInteger(span[0]) &&
      Number.isSafeInteger(span[1]) && span[0]>last && span[1]>span[0] && span[1]<=on.length/8,
      'Invalid de-essing span')
    last=span[1]
  }
  const energy = spans.map(()=>[0,0])
  let index=0, outside_peak_difference=0, peak_difference=0
  eachBlock([on,off],([a,b],offset,n)=>{
    for (let i=0;i<n;i+=4) {
      const frame = Math.floor((offset+i)/8)
      const x = a.readFloatLE(i), y = b.readFloatLE(i), diff = Math.abs(x-y)
      peak_difference = Math.max(peak_difference,diff)
      if (index<spans.length && frame>=spans[index][1]) index++
      if (index<spans.length && frame>=spans[index][0]) {
        energy[index][0] += x*x
        energy[index][1] += y*y
      } else {
        outside_peak_difference = Math.max(outside_peak_difference,diff)
        if (direct) assert(a.readUInt32LE(i)===b.readUInt32LE(i),'Direct vocal changed outside de-essing spans')
      }
    }
    assert(Number.isFinite(peak_difference),'Invalid de-essing sample')
  })
  const events = spans.map(([start_frame,end_frame],i)=>{
    const [enabled,bypassed] = energy[i]
    const reduction_db = enabled && bypassed ? 10*Math.log10(bypassed/enabled) : null
    if (direct) assert(reduction_db!==null,'Silent direct de-essing span')
    const event = {start_frame,end_frame,reduction_db}
    if (direct && report) event.peak_5ms = deessPeak(on,off,spans,i,report)
    return event
  })
  if (direct) assert(peak_difference>tolerance,'No measurable de-essing change')
  return {events,outside_peak_difference,peak_difference}
}

function listeningWindow(frame,frames) {
  const length = Math.min(frames,12*48000)
  const start = Math.max(0,Math.min(frame-6*48000,frames-length))
  return [start,start+length]
}

// Preserve the wet winner. Reuse its excerpt when possible, otherwise a
// separate control must share no playback frames with the main comparison.
function fallbackEqWindows(measured,control,frames) {
  const intersects = ([a,z],[b,y])=>a<y && b<z
  const excerpt = ([a,z])=>listeningWindow(Math.floor((a+z)/2),frames)
  if (intersects(measured,control)) return null
  const first = excerpt(measured)
  if (control[0]>=first[0] && control[1]<=first[1]) return [first]
  const second = excerpt(control)
  return intersects(first,second) ? null : [first,second]
}

// Compare the wet vocal over the marked overlap. Downstream dynamics and
// returns can change the level independently of the EQ's center gain.
// Rank equal-duration windows by wet difference energy, never by assumed masking.
function findEqChange(on,off,backing,{plan,foundation}) {
  const {phrases,rides,vocal,instrumental} = plan
  const avoid = [...rides.map(r=>[r.start,r.end]),...(foundation.evidence.response?.deess_spans ?? [])]
    .sort((a,b)=>a[0]-b[0])
  const end = Math.min(...[vocal,instrumental].map(s=>Math.floor(s.frames*48000/s.rate)))
  const block = 4800, queue = []
  let phrase=0, skip=0, best=null, energy=0
  let x=0, y=0, bed=0, delta=0, peak=0
  eachBlock([on,off,backing],([a,b,c],offset,n)=>{
    for (let i=0;i<n;i+=4) {
      const p=a.readFloatLE(i), q=b.readFloatLE(i), r=c.readFloatLE(i)
      x+=p*p
      y+=q*q
      bed+=r*r
      delta+=(p-q)**2
      peak=Math.max(peak,Math.abs(p-q))
      const z=(offset+i+4)/8
      if (z%block) continue
      assert(Number.isFinite(x+y+bed),'Invalid EQ samples')
      while (skip<avoid.length && avoid[skip][1]<=z-block) skip++
      while (phrase<phrases.length && phrases[phrase][1]<z) phrase++
      if (Math.min(x,y,bed)<=block*2e-6 || (skip<avoid.length && avoid[skip][0]<z)) {
        queue.length=0
      } else {
        queue.push({delta,peak})
        if (queue.length>5) queue.shift()
        const start=z-5*block
        if (queue.length===5 && z<=end && phrase<phrases.length && phrases[phrase][0]<=start &&
            queue.some(b=>b.peak>tolerance)) {
          const score=queue.reduce((sum,b)=>sum+b.delta,0)
          if (score>energy) {
            best=[start,z]
            energy=score
          }
        }
      }
      x=y=bed=delta=peak=0
    }
    assert(Number.isFinite(x+y+bed),'Invalid EQ samples')
  })
  return best
}

function measureEq(on,off,[a,z],requireChange=true) {
  assert(Number.isSafeInteger(a) && Number.isSafeInteger(z) && a>=0 && a<z && z<=on.length/8)
  const range = f=>({...f,offset:f.offset+8*a,length:8*(z-a)})
  validateRanges([on,off])
  let before=0, after=0, difference=0
  eachBlock([range(on),range(off)],([x,y],i,n)=>{
    for (let k=0;k<n;k+=4) {
      const p=x.readFloatLE(k), q=y.readFloatLE(k)
      before+=q*q
      after+=p*p
      difference=Math.max(difference,Math.abs(p-q))
    }
  })
  assert(Number.isFinite(before+after) && before>0 && after>0 && (!requireChange || difference>tolerance),
    'Invalid or unchanged EQ comparison')
  return {wet_change_db:10*Math.log10(after/before),peak_difference:difference}
}

function truePeak(file) {
  const meter = spawnSync('ffmpeg',['-nostdin','-nostats','-hide_banner','-xerror','-i',file,
    '-af','ebur128=peak=true:framelog=verbose','-f','null','-'],
    { encoding:'utf8', windowsHide:true, timeout:120000 })
  assert.equal(meter.status,0,'True peak measurement unavailable')
  const db = Number(meter.stderr.match(/Peak:\s+([-\d.]+) dBFS/)?.[1])
  assert(Number.isFinite(db),'True peak measurement unavailable')
  assert(db<0,'Mix has no true peak headroom ('+db+' dBTP)')
  return db
}

module.exports = { checkTrialSnapshot, trialLevel, checkTrial, checkSamples, checkSectionSamples, writeDifference, checkWetChange, checkSendSamples, measureActiveSend, measureSendCues, measureRecovery, measureLeveling, deessPoints, measureDeess, listeningWindow, fallbackEqWindows, findEqChange, measureEq, truePeak }
