// Read an existing low_mid preview. Never select another cue or open listening keys.
const fs = require('node:fs')
const path = require('node:path')
const { isDeepStrictEqual } = require('node:util')
const { parseEvidence } = require('./listen.cjs')
const { fallbackEqWindows, measureEq } = require('./trial.cjs')

class ContrastError extends Error {}
function check(ok,message) {
  if (!ok) throw new ContrastError(message)
}

// Interleaved stereo float32. Fit one positive scalar across both channels.
// Compute both errors from sample differences to avoid subtracting large energies.
function fitGain(on,off) {
  check(on.length===off.length && on.length>0 && on.length%8===0,'Unequal or incomplete stereo frames')
  let xx=0, yy=0, xy=0, change=0
  for (let i=0;i<on.length;i+=4) {
    const x=off.readFloatLE(i), y=on.readFloatLE(i)
    xx+=x*x
    yy+=y*y
    xy+=x*y
    change+=(y-x)**2
  }
  check(Number.isFinite(xx+yy+change),'Non-finite wet sample')
  const count=on.length/4
  const difference_dbfs=change>0 ? 10*Math.log10(change/count) : null
  const skip=reason=>({difference_dbfs,fit:null,reason})
  if (Math.min(xx,yy)<=count*1e-6) return skip('quiet_vocal')
  if (change<=count*1e-10) return skip('negligible_difference')
  if (xy<=1e-12*Math.sqrt(xx*yy)) return skip('no_positive_fit')
  const gain=xy/xx
  let residual=0
  for (let i=0;i<on.length;i+=4) residual+=(on.readFloatLE(i)-gain*off.readFloatLE(i))**2
  // Unity is also an allowed gain. Only roundoff can put this above one.
  check(residual<=change*(1+1e-9),'Unstable gain fit')
  const residual_fraction=Math.min(1,residual/change)
  return {difference_dbfs,fit:{gain_db:20*Math.log10(gain),explained_fraction:1-residual_fraction,residual_fraction}}
}

// print.cjs marks new renders in place. Here the marker must already exist.
// Skip metadata and audio payloads while locating the PCM range for measureEq.
function wetPrint(dir,frames) {
  const file=path.join(dir,'vocal.wav')
  const fd=fs.openSync(file,'r')
  try {
    const {size}=fs.fstatSync(fd)
    function read(at,n) {
      const b=Buffer.alloc(n)
      check(fs.readSync(fd,b,0,n,at)===n,'Truncated wet print')
      return b
    }
    const header=read(0,12)
    check(header.toString('latin1',0,4)==='RIFF' && header.readUInt32LE(4)===size-8 &&
      header.toString('latin1',8)==='WAVE','Invalid wet WAV header')
    let format=false, pcm, marked=false
    for (let at=12;at<size;) {
      const chunk=read(at,8), id=chunk.toString('latin1',0,4), length=chunk.readUInt32LE(4)
      const offset=at+8
      at=offset+length+length%2
      check(at<=size,'Truncated wet WAV chunk')
      if (id==='fmt ') {
        check(!format && length>=16,'Invalid wet WAV format')
        const fmt=read(offset,Math.min(length,40)), tag=fmt.readUInt16LE(0)
        const float=tag===3 || (tag===65534 && length>=40 && fmt.readUInt16LE(16)>=22 &&
          fmt.subarray(24).toString('hex')==='0300000000001000800000aa00389b71')
        check(float && fmt.readUInt16LE(2)===2 && fmt.readUInt32LE(4)===48000 &&
          fmt.readUInt16LE(12)===8 && fmt.readUInt16LE(14)===32,'Expected stereo 48 kHz float print')
        format=true
      } else if (id==='data') {
        check(format && !pcm && length===frames*8,'Wet print disagrees with verified frames')
        pcm={file,offset,length}
      } else if (id==='aaPr') {
        check(!marked && length===16 && read(offset,16).toString('latin1')==='meek-aa-print-v1','Invalid print marker')
        marked=true
      }
    }
    check(pcm && marked,'Expected a marked vocal print')
    return pcm
  } finally {
    fs.closeSync(fd)
  }
}

// Compare spectral shares rather than absolute band energy. The same gain
// on every frequency cancels even when the two channels sum to silence.
function lowMidShare(on,off) {
  const size=4800, frames=on.length/8
  check(on.length===off.length && Number.isInteger(frames) && frames>=size,'Invalid low-mid window')
  // Space complete 100 ms windows evenly, including both ends of the cue.
  const steps=Math.ceil((frames-size)/(size/2))
  const taper=Float64Array.from({length:size},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/size))
  const energy=taper.reduce((sum,x)=>sum+x*x,0)
  const coeff=Float64Array.from({length:26},(_,i)=>2*Math.cos(2*Math.PI*(25+i)/size))
  const block=new Float64Array(size)
  function share(bytes) {
    let band=0, total=0
    for (let n=0;n<=steps;n++) {
      const start=steps ? Math.round(n*(frames-size)/steps) : 0
      for (const channel of [0,4]) {
        for (let i=0;i<size;i++) {
          const x=bytes.readFloatLE(8*(start+i)+channel)*taper[i]
          block[i]=x
          total+=x*x
        }
        // Goertzel power at the 10 Hz bins from 250 through 500 Hz.
        for (const c of coeff) {
          let a=0, b=0
          for (let i=0;i<size;i++) {
            const t=block[i]+c*a-b
            b=a
            a=t
          }
          band+=a*a+b*b-c*a*b
        }
      }
    }
    // Include both sides of the real spectrum, with the same Hann weights
    // in the broadband denominator and the absolute power floor.
    band*=2/size
    check(Number.isFinite(total+band),'Non-finite low-mid measurement')
    return band>2*(steps+1)*energy*1e-6 ? band/total : null
  }
  const x=share(on), y=share(off)
  return x===null || y===null ? {change_db:null,reason:'quiet_low_mids'} :
    {change_db:10*Math.log10(x/y),reason:null}
}

function samples(pcm,[start,end]) {
  const b=Buffer.alloc((end-start)*8)
  const fd=fs.openSync(pcm.file,'r')
  try {
    check(fs.readSync(fd,b,0,b.length,pcm.offset+start*8)===b.length,'Truncated wet cue')
    return b
  } finally {
    fs.closeSync(fd)
  }
}

function main(args) {
  check(args.length===1,'Usage: node scripts/eq-contrast.cjs PREVIEW_FOLDER')
  const dir=args[0], trial=path.join(dir,'trial')
  const report=folder=>parseEvidence(fs.readFileSync(path.join(folder,'verified.json'),'utf8'),'Duplicate evidence field')
  const original=report(dir), bypass=report(trial)
  const {frames,processing}=original
  const {comparison}=bypass
  check(original.passed===true && bypass.passed===true && original.project==='Space' && bypass.project==='Trial' &&
    Number.isSafeInteger(frames) && frames>0 && frames===bypass.frames &&
    comparison?.rollback_project==='Space' && comparison.trial_bypass==='low_mid' &&
    comparison.backing_identical===true,'Expected a verified low-mid bypass trial')
  const eq=comparison.eq_check
  const stage=processing?.stages?.[0]
  check(stage?.role==='low_mid' && stage.effect==='ReaEQ' &&
    processing.stages.every(s=>s.status==='confirmed') && processing.stages.filter(s=>s.effect==='ReaEQ').length===1 &&
    [-.5,-1,-1.5].includes(eq?.gain_db) && stage.controls?.some(c=>c.index===4 &&
      c.planned===eq.gain_db && c.measured===eq.gain_db),'Unconfirmed EQ gain')
  const expected=structuredClone(processing)
  expected.stages[0].status='bypassed'
  check(isDeepStrictEqual(expected,bypass.processing),'Processing differs beyond EQ bypass')

  const {overlap,measured_window,control}=eq
  const valid=w=>Array.isArray(w) && w.length===2 && w.every(Number.isSafeInteger) &&
    w[0]>=0 && w[1]<=frames && w[1]-w[0]>=24000 && w[1]-w[0]<=96000
  check((control===null)===(eq.control_change===undefined),'Inconsistent control evidence')
  if (overlap===null) {
    check(valid(measured_window) && measured_window[1]-measured_window[0]===24000 &&
      measured_window[0]%4800===0,'Invalid measured EQ window')
    if (control===null) {
      check(eq.control_monitor===undefined,'Unexpected EQ control monitor')
    } else {
      check(valid(control) && control.every(i=>i%480===0),'Invalid dry EQ control')
      const windows=fallbackEqWindows(measured_window,control,frames)
      const matches=(monitor,[a,z])=>monitor?.start_frame===a && monitor.end_frame_exclusive===z
      check(windows && matches(comparison.monitor,windows[0]) &&
        (windows.length===1 ? eq.control_monitor===undefined : matches(eq.control_monitor,windows[1])),
        'Invalid measured EQ control comparison')
    }
  } else {
    check(valid(overlap) && measured_window===undefined && (control===null ||
      valid(control) && (control[1]<=overlap[0] || control[0]>=overlap[1])),'Invalid EQ audition windows')
  }
  const on=wetPrint(dir,frames), off=wetPrint(trial,frames)
  function contrast(cue,window,saved) {
    const {wet_change_db,peak_difference}=measureEq(on,off,window,cue!=='control')
    check(Number.isFinite(saved?.wet_change_db) && Math.abs(wet_change_db-saved.wet_change_db)<=1e-9 &&
      peak_difference===saved.peak_difference,'Wet cue disagrees with saved measurement')
    const enabled=samples(on,window), bypassed=samples(off,window)
    return {cue,start_frame:window[0],end_frame_exclusive:window[1],wet_change_db,
      ...fitGain(enabled,bypassed),low_mid_share:lowMidShare(enabled,bypassed)}
  }
  const windows=[contrast(overlap?'overlap':'measured_window',overlap??measured_window,eq)]
  if (control) windows.push(contrast('control',control,eq.control_change))
  return {sample_rate:48000,bell_gain_db:eq.gain_db,windows}
}

module.exports={fitGain,lowMidShare,main}
if (require.main===module) {
  try { console.log(JSON.stringify({ok:true,...main(process.argv.slice(2))})) }
  catch (error) {
    console.log(JSON.stringify({ok:false,error:error instanceof ContrastError ? error.message : 'Check verified reports and wet prints'}))
    process.exitCode=1
  }
}
