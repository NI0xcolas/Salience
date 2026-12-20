// A print made of individual dots, with a movable aperture. The grid and
// linework are rasterized once. Pointer movement only redraws the iris.
export function drawFocus(canvas, runner) {
  const ctx=canvas.getContext('2d')
  const plate=document.createElement('canvas')
  plate.width=canvas.width
  plate.height=canvas.height
  const p=plate.getContext('2d')
  const style=getComputedStyle(canvas)
  const ink=style.getPropertyValue('--ink'), paper=style.getPropertyValue('--main')
  const orange=style.getPropertyValue('--brand'), tau=2*Math.PI
  const arc=(c,x,y,r,fill)=>{
    c.beginPath()
    c.arc(x,y,r,0,tau)
    c.fillStyle=fill
    c.fill()
  }
  function line(x,y,u,v,width=1,color=ink){
    p.strokeStyle=color
    p.lineWidth=width
    p.beginPath()
    p.moveTo(x,y)
    p.lineTo(u,v)
    p.stroke()
  }
  p.translate(450,300)
  p.globalAlpha=.20
  for(let x=-400;x<=400;x+=50)line(x,-250,x,250,1.5)
  for(let y=-250;y<=250;y+=50)line(-400,y,400,y,1.5)
  p.globalAlpha=.5
  for(const x of [-1,1])for(const y of [-1,1]){
    const u=x*400,v=y*250
    line(u-11,v,u+11,v,2.6)
    line(u,v-11,u,v+11,2.6)
    line(u,v,0,0,1)
  }
  for(let x=-400;x<=400;x+=10)line(x,0,x,x%50?5:11,1.5)
  p.globalAlpha=1
  // The upper and lower curves meet at the same pair of registration marks.
  const phase={scan:1.2,research:2.1,codex:3.4,handoff:4}[runner]||0
  for(const side of [-1,1]){
    for(let i=0;i<24;i++){
      const f=i/23
      for(let j=-44;j<=44;j++){
        const u=j/44, edge=1-u*u
        const x=u*(357-92*f)+38*side*Math.sin(f*4+phase)*edge
        const y=side*(136+127*f)*Math.pow(edge,.75+f*.91)
        const wave=Math.cos(f*7.4+side*u*3.6+phase)*.5+.5
        const radius=(.65+Math.pow(1-f,.9)*(3.65+wave*2))*Math.pow(edge,.18)
        if(radius>.55)arc(p,x,y,radius,ink)
      }
    }
  }
  const eye=new Path2D('M-352 0 Q0 -310 352 0 Q0 310 -352 0Z')
  p.fillStyle=paper
  p.fill(eye)
  p.lineWidth=5
  p.strokeStyle=ink
  p.stroke(eye)
  for(const side of [-1,1]){
    for(let x=147;x<335;x+=7){
      const h=(1-(x/352)**2)*154
      for(let y=-h;y<h;y+=7){
        const r=(Math.abs(y/h)**4+(x/352)**6)*2
        if(r>.47)arc(p,x*side,y,r,ink)
      }
    }
    arc(p,side*353,0,9,orange)
  }
  // Cache the stipple pattern so moving the eye is a single composite.
  const iris=document.createElement('canvas')
  iris.width=iris.height=304
  const pigment=iris.getContext('2d')
  pigment.translate(152,152)
  ctx.translate(450,300)
  function print(x,y) {
    ctx.clearRect(-450,-300,900,600)
    ctx.drawImage(plate,-450,-300)
    ctx.save()
    ctx.clip(eye)
    ctx.translate(x,y)
    ctx.drawImage(iris,-152,-152)
    ctx.restore()
  }
  arc(pigment,0,0,150,orange)
  for(let ring=0;ring<10;ring++){
    const r=144-ring*6.1, n=108
    for(let j=0;j<n;j++){
      const a=tau*j/n+ring*.019
      arc(pigment,Math.sin(a)*r,Math.cos(a)*r,(11-ring)*.24,'#161612')
    }
  }
  arc(pigment,0,0,68,'#171814')
  arc(pigment,28,-31,17,'#fffdf2')
  print(0,0)
  if(matchMedia('(prefers-reduced-motion: reduce), (pointer: coarse)').matches)return
  canvas.onpointermove=event=>{
    const rect=canvas.getBoundingClientRect()
    print(125*((event.clientX-rect.left)/rect.width-.5),62*((event.clientY-rect.top)/rect.height-.5))
  }
  canvas.onpointerleave=()=>print(0,0)
}
