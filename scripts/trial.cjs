// A single reversible post-insert vocal fader audition, separate from the plan.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { spawnSync } = require('node:child_process')

function trialLevel(plan,raw) {
  const delta = Number(raw)
  assert(!plan.neutral && /^[-+]?\d+(?:\.\d{1,2})?$/.test(raw) &&
    Math.abs(delta)>=0.1 && Math.abs(delta)<=1,
    'Use one vocal trial of 0.10 to 1.00 dB in either direction on a non-neutral preview')
  const level = Number((plan.vocal_db+delta).toFixed(2))
  assert(level>=-60 && level<=6 && Math.abs(level-plan.instrumental_db)<=6.001,
    'Vocal trial exceeds the fader or relative level limit')
  return level
}

function checkTrial(before,after,level) {
  assert(Number.isFinite(after.vocal.db) && Math.abs(after.vocal.db-level)<0.001,
    'Requested vocal fader level did not survive reopening')
  assert.deepEqual(after,{...before,vocal:{...before.vocal,db:after.vocal.db}},
    'Additional settings changed in the trial')
}

// Use the PCM ranges already checked by markPrint. Read a block at a time,
// including any room and echo tail. The backing must be bit-identical.
function eachBlock(before,after,check) {
  assert.equal(before.length,after.length)
  const files = [before,after]
  const handles = []
  const buffers = files.map(()=>Buffer.alloc(65536))
  try {
    for (const f of files) handles.push(fs.openSync(f.file,'r'))
    for (let i=0;i<before.length;i+=buffers[0].length) {
      const n = Math.min(before.length-i,buffers[0].length)
      for (const [j,f] of files.entries()) {
        assert.equal(fs.readSync(handles[j],buffers[j],0,n,f.offset+i),n)
      }
      check(buffers[0],buffers[1],i,n)
    }
  } finally {
    for (const fd of handles) fs.closeSync(fd)
  }
}

function checkSamples(before,after,gain) {
  let error = 0
  eachBlock(before,after,(a,b,i,n)=>{
    if (gain===1) {
      assert(a.subarray(0,n).equals(b.subarray(0,n)),'Trial backing changed')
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

function checkSectionSamples(before,after,{start,end,delta,ramp},{up,down}) {
  for (const f of [before,after]) {
    assert(Number.isSafeInteger(f.offset) && f.offset>=0 && Number.isSafeInteger(f.length) &&
      f.length>0 && f.length%8===0 && Number.isSafeInteger(f.offset+f.length),'Invalid section PCM range')
  }
  assert(Number.isSafeInteger(start) && Number.isSafeInteger(end) && start>=0 && end<=before.length/8 &&
    ramp===28800 && end-start>2*ramp && Number.isFinite(delta) && delta!==0 && Math.abs(delta)<=1.5,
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
  const tolerance = 1e-5
  let error = 0, changed = false
  eachBlock(before,after,(a,b,offset,n)=>{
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

module.exports = { trialLevel, checkTrial, checkSamples, checkSectionSamples, truePeak }
