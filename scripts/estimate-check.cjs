// Given 100 ms of an estimated vocal, how much of its energy can we
// predict from nearby backing samples? Check on different samples from
// the ones used to fit the prediction. No reconstructed signal is saved.
const {correlator}=require('./timing-correlation.cjs')
const frames = 4800, chunk = 480 // ten alternating 10 ms chunks
const predictors = 8 // both channels at -1, 0 and +1 frames, plus cubic terms
const size = predictors+2

// Accumulate the lower triangle of the joint second-moment matrix.
// The last two columns of the design are the vocal channels.
function moments(vocal,backing,start,parity) {
  const m = Array.from({length:size},()=>new Float64Array(size))
  const x = new Float64Array(size)
  for(let j=parity*chunk;j<frames;j+=2*chunk) {
    for(let i=j;i<j+chunk;i++) {
      const k=start+2*i
      // Pad each chunk independently. No adjacent sample crosses folds.
      x[0]=i===j ? 0 : backing[k-2]
      x[1]=i===j ? 0 : backing[k-1]
      x[2]=backing[k]; x[3]=backing[k+1]
      x[4]=i===j+chunk-1 ? 0 : backing[k+2]
      x[5]=i===j+chunk-1 ? 0 : backing[k+3]
      x[6]=x[2]*x[2]*x[2]; x[7]=x[3]*x[3]*x[3]
      x[predictors]=vocal[k]; x[predictors+1]=vocal[k+1]
      for(let a=0;a<size;a++){
        const row=m[a]
        for(let b=0;b<=a;b++) row[b]+=x[a]*x[b]
      }
    }
  }
  return m
}

function vocalPower(m) {
  return m[predictors][predictors]+m[predictors+1][predictors+1]
}

// Solve the normal equations via Cholesky with a small ridge to
// handle dual mono and silence. Fit on one half, score on the other.
function residual(train,test) {
  let scale=0
  for(let i=0;i<predictors;i++) scale+=train[i][i]
  if(!scale) return vocalPower(test)
  const l=Array.from({length:size},()=>new Float64Array(predictors))
  for(let j=0;j<predictors;j++){
    for(let i=j;i<size;i++) {
      let s=train[i][j]
      for(let k=0;k<j;k++) s-=l[i][k]*l[j][k]
      l[i][j]=i===j?Math.sqrt(s+scale*1e-6):s/l[j][j]
    }
  }
  let error=0
  for(const c of [predictors,predictors+1]) {
    const weight=l[c]
    for(let i=predictors-1;i>=0;i--) {
      for(let j=i+1;j<predictors;j++) weight[i]-=weight[j]*l[j][i]
      weight[i]/=l[i][i]
    }
    // Squared error of vocal - prediction, from held-out moments.
    error+=test[c][c]
    for(let i=0;i<predictors;i++){
      let term=weight[i]*test[i][i]-2*test[c][i]
      for(let j=0;j<i;j++) term+=2*weight[j]*test[i][j]
      error+=weight[i]*term
    }
  }
  return error
}

function sharedPower(vocal,backing,start) {
  const a=moments(vocal,backing,start,0), b=moments(vocal,backing,start,1)
  const total=vocalPower(a)+vocalPower(b)
  if(!total) return 0
  return Math.max(0,Math.min(1,1-(residual(a,b)+residual(b,a))/total))
}

// Look for a shifted copy in the middle 20 ms. Estimate the gain there
// for each channel and test that prediction only on the other 80 ms.
function shiftedPower(vocal,backing,start,match) {
  const center=start/2+1920
  const peaks=[0,1].map(c=>match(backing,vocal,center,c))
    .filter(p=>p && Math.abs(p.lagFrames)>1 && Math.abs(p.correlation)>=.4)
  let best=0
  for(const lag of new Set(peaks.map(p=>p.lagFrames))) {
    const gains=[0,1].map(ch=>{
      let xy=0,xx=0
      for(let j=center;j<center+960;j++){
        const x=backing[2*(j+lag)+ch]
        xy+=x*vocal[2*j+ch]; xx+=x*x
      }
      return xx>0?xy/xx:0
    })
    let total=0,error=0
    for(let j=0;j<frames;j++){
      if(j>=1920&&j<2880)continue
      for(let ch=0;ch<2;ch++){
        const y=vocal[start+2*j+ch]
        const x=j+lag<0||j+lag>=frames ? 0 : backing[start+2*(j+lag)+ch]
        total+=y*y
        error+=(y-gains[ch]*x)**2
      }
    }
    if(total>0)best=Math.max(best,1-error/total)
  }
  return best
}

// Stress the original selection. Keep the original denominator and
// activity gate, even when the test removes low-energy vocal blocks.
function checkEstimate(vocal,backing,paired,gate,required,median,distribution) {
  const retained=[]
  const match=correlator(48000,960,960,1e-9)
  let shared=0, firstShared=null, firstWeak=null
  for(const {power,offset_ms} of paired) {
    const start=offset_ms*48*2 // interleaved stereo, 48 frames per ms
    let fraction=sharedPower(vocal,backing,start)
    if(fraction<.5 && power[0]*(1-fraction)>=2*gate) {
      fraction=Math.max(fraction,shiftedPower(vocal,backing,start,match))
    }
    // Remove mostly predictable blocks and require twice the vocal
    // gate power (about 3 dB of margin) after discounting shared energy.
    if(fraction<0.5 && power[0]*(1-fraction)>=2*gate) {
      retained.push(10*Math.log10(power[0]/power[1]))
    } else if(fraction>=0.5 || power[0]>=2*gate) {
      shared++
      firstShared??=offset_ms
    } else firstWeak??=offset_ms
  }
  const failed=retained.length<required ? 'overlap' :
    Math.abs(distribution(retained).median-median)>1 ? 'median' : null
  return {failed,required_blocks:required,retained_blocks:retained.length,
    shared_blocks:shared,marginal_blocks:paired.length-retained.length-shared,
    first_review_ms:firstShared??firstWeak}
}

module.exports={checkEstimate}
