// Normalized cross-correlation of a backing window against full mix windows.
// Lag is in native frames relative to the supplied mix offset.
// Reuse the transform tables and working memory for every channel and window.
function correlator(rate,width,radius=rate,cutoff=1e-6) {
  const size=2**Math.ceil(Math.log2(width+2*radius))
  const zeros=()=>new Float64Array(size)
  const x=zeros(),xi=zeros(),y=zeros(),yi=zeros()
  const reverse=new Uint32Array(size)
  const cos=new Float64Array(size/2),sin=new Float64Array(size/2)
  for(let i=0;i<size;i++) reverse[i]=(reverse[i>>1]>>1)|((i&1)*(size>>1))
  for(let i=0;i<size/2;i++) {
    cos[i]=Math.cos(2*Math.PI*i/size)
    sin[i]=Math.sin(2*Math.PI*i/size)
  }
  function fft(a,b,sign) {
    for(let i=0;i<size;i++) {
      const j=reverse[i]
      if(j<=i)continue
      const t=a[i],u=b[i]
      a[i]=a[j]; b[i]=b[j]; a[j]=t; b[j]=u
    }
    for(let step=1;step<size;step*=2) {
      const stride=size/(2*step)
      for(let start=0;start<size;start+=2*step) {
        for(let i=start,k=0;i<start+step;i++,k+=stride) {
          const j=i+step, c=cos[k], s=sign*sin[k]
          const t=c*a[j]-s*b[j],u=s*a[j]+c*b[j]
          a[j]=a[i]-t; b[j]=b[i]-u; a[i]+=t; b[i]+=u
        }
      }
    }
  }

  return (mix,bed,start,ch,offsetLag=0)=>{
    x.fill(0); xi.fill(0); y.fill(0); yi.fill(0)
    let mean=0, energy=0
    for(let j=0;j<width;j++)mean+=bed[2*(start+j)+ch]/width
    for(let j=0;j<width;j++){
      const value=bed[2*(start+j)+ch]-mean
      y[width-1-j]=value
      energy+=value*value
    }
    if(energy<width*cutoff)return null
    // At the edges restrict the search to real samples in the mix.
    const center=start+offsetLag
    const before=Math.min(radius,center)
    const after=Math.min(radius,mix.length/2-center-width)
    const span=before+after
    const offset=2*(center-before)+ch
    let sum=0,power=0
    for(let j=0;j<span+width;j++) {
      const value=x[j]=mix[offset+2*j]
      if(j<width){ sum+=value; power+=value*value }
    }
    // Circular wrap reaches at most width-2. Keep only full windows from width-1.
    fft(x,xi,-1); fft(y,yi,-1)
    for(let j=0;j<size;j++) {
      const real=x[j]*y[j]-xi[j]*yi[j]
      xi[j]=x[j]*yi[j]+xi[j]*y[j]
      x[j]=real
    }
    fft(x,xi,1)
    let best=-1,at=-1,correlation=0,gain=0
    for(let j=0;j<=span;j++) {
      const ac=power-sum*sum/width
      const dot=x[j+width-1]/size
      const r=ac<cutoff*width?0:Math.max(-1,Math.min(1,dot/Math.sqrt(ac*energy)))
      const magnitude=y[j]=Math.abs(r)
      if(ac>=cutoff*width && magnitude>best){
        best=magnitude; at=j; correlation=r; gain=Math.abs(dot)/energy
      }
      if(j<span) {
        const a=mix[offset+2*j],b=mix[offset+2*(j+width)]
        sum+=b-a
        power+=b*b-a*a
      }
    }
    if(at<0)return null
    let runnerUp=0,near=0
    for(let j=0;j<=span;j++){
      if(Math.abs(j-at)>rate/1000) runnerUp=Math.max(runnerUp,y[j])
      else if(j!==at) near=Math.max(near,y[j])
    }
    return {lagFrames:at-before,correlation,runnerUp,margin:best-runnerUp,
      localMargin:best-near,gainDb:gain>0?20*Math.log10(gain):null}
  }
}

module.exports={correlator}
