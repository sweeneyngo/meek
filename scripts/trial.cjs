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
function checkSamples(before,after,gain) {
  assert.equal(before.length,after.length)
  const files = [before,after]
  const handles = []
  const buffers = files.map(()=>Buffer.alloc(65536))
  let error = 0
  try {
    for (const f of files) handles.push(fs.openSync(f.file,'r'))
    for (let i=0;i<before.length;i+=buffers[0].length) {
      const n = Math.min(before.length-i,buffers[0].length)
      for (const [j,f] of files.entries()) {
        assert.equal(fs.readSync(handles[j],buffers[j],0,n,f.offset+i),n)
      }
      if (gain===1) {
        assert(buffers[0].subarray(0,n).equals(buffers[1].subarray(0,n)),'Trial backing changed')
        continue
      }
      for (let j=0;j<n;j+=4) {
        const diff = buffers[0].readFloatLE(j)*gain-buffers[1].readFloatLE(j)
        error = Math.max(error,Math.abs(diff))
      }
      assert(error<=0.00001,'Trial vocal differs from the expected fader move')
    }
  } finally {
    for (const fd of handles) fs.closeSync(fd)
  }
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

module.exports = { trialLevel, checkTrial, checkSamples, truePeak }
