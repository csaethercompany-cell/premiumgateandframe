/* Liquid droplet animation. One file, no libraries, plain 2D canvas. See LIQUID-DROPLET-README.md.
   NOT an intro. The startup animations (Horizon, Stamp) are separate and unchanged.
   This only runs in the places listed in PLACES below, and refuses to run anywhere else.
   It draws only on the element you give it. It never reads or writes carts, totals, receipts or settings. */
(function(root){
const PRINT=false;
const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x));
const eo=x=>{x=clamp(x);return 1-Math.pow(1-x,3)};
const eio=x=>{x=clamp(x);return x<.5?4*x*x*x:1-Math.pow(-2*x+2,3)/2};
const lin=(c,x0,y0,x1,y1,st)=>{const g=c.createLinearGradient(x0,y0,x1,y1);st.forEach(s=>g.addColorStop(s[0],s[1]));return g};
const rad=(c,x,y,r,st,fx,fy)=>{const g=c.createRadialGradient(fx??x,fy??y,0,x,y,r);st.forEach(s=>g.addColorStop(s[0],s[1]));return g};
/* ---------------- ten styles: every box has straight, square corners ---------------- */
const STY={};
const strokeBox=(c,g,w,col,inset=0)=>{c.lineJoin='miter';c.miterLimit=10;c.lineWidth=w;c.strokeStyle=col;c.strokeRect(g.ox0+w/2+inset,g.oy0+w/2+inset,g.ox1-g.ox0-w-inset*2,g.oy1-g.oy0-w-inset*2)};
STY.a1={n:'Chrome Cell',tw:4,bg:'#0B0D12',lb:'#0B0D12',
 back(c,g){c.fillStyle=lin(c,0,g.iy0,0,g.iy1,[[0,'#1B2030'],[1,'#0A0C12']]);c.fillRect(g.ix0,g.iy0,g.ix1-g.ix0,g.iy1-g.iy0);
  c.fillStyle=lin(c,g.ix0,0,g.ix0+14,0,[[0,'rgba(255,61,154,.55)'],[1,'rgba(255,61,154,0)']]);c.fillRect(g.ix0,g.iy0,14,g.iy1-g.iy0);
  c.fillStyle=lin(c,g.ix1,0,g.ix1-14,0,[[0,'rgba(47,123,255,.55)'],[1,'rgba(47,123,255,0)']]);c.fillRect(g.ix1-14,g.iy0,14,g.iy1-g.iy0)},
 fill(c,g){return lin(c,g.ix0,0,g.ix1,0,[[0,'#FF5BA8'],[.22,'#EDEDF5'],[.5,'#A3ABBC'],[.78,'#EDEDF5'],[1,'#4C8DFF']])},
 over(c,g,A){c.fillStyle=lin(c,0,A.sb,0,g.iy1,[[0,'rgba(255,255,255,0)'],[.15,'rgba(0,0,0,.12)'],[1,'rgba(0,0,0,.55)']]);c.fillRect(g.ix0,A.sb-12,g.ix1-g.ix0,g.iy1-A.sb+14);A.surf(c,'rgba(255,255,255,.95)',1.1)},
 drop(c,g,A,d){c.fillStyle=rad(c,d.x,d.y,d.r,[[0,'#fff'],[.4,'#DADDEA'],[1,'#6A7285']],d.x-d.r*.3,d.y-d.r*.3);A.blob(c,d)},
 front(c,g){strokeBox(c,g,4,lin(c,g.ox0,g.oy0,g.ox1,g.oy1,[[0,'#F4F5FA'],[.35,'#8E96A8'],[.6,'#EEF0F6'],[1,'#5A6172']]));strokeBox(c,g,.6,'rgba(255,255,255,.7)',4);
  c.save();c.shadowBlur=7;c.shadowColor='#FF3D9A';c.fillStyle='#FF3D9A';c.fillRect(g.ox0-.8,g.oy0+6,.9,g.oy1-g.oy0-12);c.shadowColor='#2F7BFF';c.fillStyle='#2F7BFF';c.fillRect(g.ox1-.1,g.oy0+6,.9,g.oy1-g.oy0-12);c.restore()},
 wm:{f:'Inter',w:600,t:-.02,caps:0,fs:15},mc:'#111'};
STY.a2={n:'Hairline',tw:1,bg:'#121214',lb:'#121214',
 back(){},fill(){return 'rgba(255,255,255,.94)'},over(c,g,A){A.surf(c,'#fff',.6)},
 drop(c,g,A,d){c.fillStyle='#fff';A.blob(c,d)},
 front(c,g){[['rgba(255,40,90,.7)',.7],['rgba(30,220,255,.7)',-.7],['#fff',0]].forEach(o=>{c.save();c.translate(o[1],0);strokeBox(c,g,1,o[0]);c.restore()})},
 wm:{f:'Work Sans',w:200,t:.34,caps:1,fs:13},mc:'#111',mo:{r:3.3,hh:.5,T:1.55,damp:.9955,spl:2.0,np:6,vx:-3,dip:.24,jh:17,jw:.9}};
STY.a3={n:'Mercury',tw:5,bg:'#08080A',lb:'#08080A',
 back(c,g){c.fillStyle='#0C0C0F';c.fillRect(g.ix0,g.iy0,g.ix1-g.ix0,g.iy1-g.iy0)},
 fill(c,g,A){return lin(c,0,A.sb,0,g.iy1,[[0,'#E7EAF0'],[.18,'#7D838F'],[.6,'#2A2D34'],[1,'#121317']])},
 over(c,g,A){A.surf(c,'#fff',1.6,3.2,.55);A.surf(c,'rgba(255,255,255,.95)',.8)},
 drop(c,g,A,d){c.fillStyle=rad(c,d.x,d.y,d.r,[[0,'#fff'],[.25,'#B9BEC9'],[.7,'#30333B'],[1,'#0D0E11']],d.x-d.r*.35,d.y-d.r*.4);A.blob(c,d)},
 front(c,g){strokeBox(c,g,5,'#1B1C21');strokeBox(c,g,.7,'rgba(255,255,255,.65)',0);strokeBox(c,g,.7,'rgba(255,255,255,.3)',4.3)},
 wm:{f:'Instrument Serif',w:400,t:0,caps:0,fs:20},mc:'#111'};
STY.a4={n:'Pink to Blue',tw:2.5,bg:'#0A0B24',lb:'#0A0B24',
 back(c,g){c.fillStyle='#10123A';c.fillRect(g.ix0,g.iy0,g.ix1-g.ix0,g.iy1-g.iy0)},
 fill(c,g){return lin(c,g.ix0,g.iy1,g.ix1,g.iy0,[[0,'#FF2E93'],[.5,'#B04CFF'],[1,'#2E8BFF']])},
 over(c,g,A){c.fillStyle=lin(c,0,A.sb,0,A.sb+16,[[0,'rgba(255,255,255,.4)'],[1,'rgba(255,255,255,0)']]);c.fillRect(g.ix0,A.sb-6,g.ix1-g.ix0,24);A.surf(c,'rgba(255,255,255,.9)',1)},
 drop(c,g,A,d){c.fillStyle=lin(c,d.x-d.r,d.y+d.r,d.x+d.r,d.y-d.r,[[0,'#FF2E93'],[1,'#2E8BFF']]);A.blob(c,d)},
 front(c,g){strokeBox(c,g,2.5,'#fff');[[g.ox0,g.oy0],[g.ox1,g.oy0],[g.ox0,g.oy1],[g.ox1,g.oy1]].forEach(p=>{c.fillStyle='#fff';c.fillRect(p[0]-2.2,p[1]-2.2,4.4,4.4)})},
 wm:{f:'Bricolage Grotesque',w:600,t:-.02,caps:0,fs:16},mc:'#111'};
STY.a5={n:'Level Gauge',tw:2,bg:'#0D1114',lb:'#0D1114',
 back(c,g){c.fillStyle='#12181D';c.fillRect(g.ix0,g.iy0,g.ix1-g.ix0,g.iy1-g.iy0)},
 fill(c,g){return lin(c,0,g.iy0,0,g.iy1,[[0,'#5BE3FF'],[1,'#0A7BFF']])},
 over(c,g,A){c.fillStyle='rgba(255,255,255,.12)';c.fillRect(g.ix0+5,A.sb,3,g.iy1-A.sb);A.surf(c,'#fff',.9)},
 drop(c,g,A,d){c.fillStyle='#8EEBFF';A.blob(c,d)},
 front(c,g){strokeBox(c,g,2,'#C9D3DB');c.fillStyle='#C9D3DB';for(let i=0;i<=10;i++){const y=g.iy1-(g.iy1-g.iy0)*i/10;c.fillRect(g.ox0-(i%5==0?9:5),y-.35,(i%5==0?9:5),.7)}},
 wm:{f:'JetBrains Mono',w:400,t:.18,caps:1,fs:12},mc:'#111'};
STY.b6={n:'Open Tank',tw:4,bg:'#09090B',lb:'#09090B',open:1,jump:'high',
 back(c,g){c.fillStyle='#101114';c.fillRect(g.ix0,g.iy0,g.ix1-g.ix0,g.iy1-g.iy0)},
 fill(c,g){return lin(c,0,g.iy0,0,g.iy1,[[0,'#D8FF5A'],[1,'#8FD400']])},
 over(c,g,A){A.surf(c,'#F4FFC8',1)},
 drop(c,g,A,d){c.fillStyle='#D8FF5A';A.blob(c,d)},
 front(c,g){c.fillStyle='#C9CDD6';c.fillRect(g.ox0,g.oy0,g.tw,g.oy1-g.oy0);c.fillRect(g.ox1-g.tw,g.oy0,g.tw,g.oy1-g.oy0);c.fillRect(g.ox0,g.oy1-g.tw,g.ox1-g.ox0,g.tw);c.fillStyle='#fff';c.fillRect(g.ox0-2,g.oy0,g.tw+4,1.4);c.fillRect(g.ox1-g.tw-2,g.oy0,g.tw+4,1.4)},
 wm:{f:'Space Grotesk',w:700,t:-.03,caps:0,fs:16},mc:'#111'};
STY.b7={n:'Viewfinder',tw:3,bg:'#0F1013',lb:'#0F1013',
 back(){},fill(c,g){return lin(c,0,g.iy0,0,g.iy1,[[0,'#F2F7FF'],[1,'#7FA6FF']])},
 over(c,g,A){A.surf(c,'#fff',1)},drop(c,g,A,d){c.fillStyle='#EAF2FF';A.blob(c,d)},
 front(c,g){c.fillStyle='#fff';const L=16,t=3;[[g.ox0,g.oy0,1,1],[g.ox1,g.oy0,-1,1],[g.ox0,g.oy1,1,-1],[g.ox1,g.oy1,-1,-1]].forEach(p=>{c.fillRect(Math.min(p[0],p[0]+p[2]*L),p[1]-(p[3]<0?t:0),L,t);c.fillRect(p[0]-(p[2]<0?t:0),Math.min(p[1],p[1]+p[3]*L),t,L)})},
 wm:{f:'Jost',w:400,t:.4,caps:1,fs:13},mc:'#111'};
STY.b8={n:'Ledger Block',tw:9,bg:'#E9E6DF',lb:'#E9E6DF',
 back(){},fill(){return '#0C0D10'},over(c,g,A){},drop(c,g,A,d){c.fillStyle='#0C0D10';A.blob(c,d)},
 front(c,g){c.fillStyle='#F4F2EC';const t=g.tw;c.fillRect(g.ox0,g.oy0,g.ox1-g.ox0,t);c.fillRect(g.ox0,g.oy1-t,g.ox1-g.ox0,t);c.fillRect(g.ox0,g.oy0,t,g.oy1-g.oy0);c.fillRect(g.ox1-t,g.oy0,t,g.oy1-g.oy0);c.strokeStyle='#0C0D10';c.lineWidth=1.4;c.strokeRect(g.ox0+.7,g.oy0+.7,g.ox1-g.ox0-1.4,g.oy1-g.oy0-1.4)},
 wm:{f:'Barlow Condensed',w:700,t:.12,caps:1,fs:19},mc:'#111',light:1,mo:{r:6.4,hh:.27,T:1.0,damp:.972,spl:5.6,np:14,vx:-7,dip:.5,jh:9,jw:2.6}},
STY.b9={n:'Echo Frame',tw:4,bg:'#0C0A1A',lb:'#0C0A1A',
 back(c,g){c.fillStyle='#140F2B';c.fillRect(g.ix0,g.iy0,g.ix1-g.ix0,g.iy1-g.iy0)},
 fill(c,g){return lin(c,0,g.iy0,0,g.iy1,[[0,'#A56BFF'],[1,'#27D3FF']])},
 over(c,g,A){A.surf(c,'#fff',.9)},drop(c,g,A,d){c.fillStyle='#CDB4FF';A.blob(c,d)},
 front(c,g,A){strokeBox(c,g,4,'#fff');A.rips.forEach(r=>{const k=clamp((A.t-r)/1.6);if(k<=0||k>=1)return;const e=eo(k)*16;c.strokeStyle=`rgba(190,160,255,${.8*(1-k)})`;c.lineWidth=.8;c.strokeRect(g.ox0-e,g.oy0-e,g.ox1-g.ox0+2*e,g.oy1-g.oy0+2*e)});c.strokeStyle='rgba(255,255,255,.28)';c.lineWidth=.6;c.strokeRect(g.ox0-5,g.oy0-5,g.ox1-g.ox0+10,g.oy1-g.oy0+10)},
 wm:{f:'DM Sans',w:500,t:-.01,caps:0,fs:16},mc:'#111'};
STY.b10={n:'Scanline',tw:2,bg:'#0A0C0E',lb:'#0A0C0E',
 back(c,g){c.fillStyle='#0E1215';c.fillRect(g.ix0,g.iy0,g.ix1-g.ix0,g.iy1-g.iy0)},
 fill(c,g){return lin(c,g.ix0,0,g.ix1,0,[[0,'#FF4FA3'],[1,'#3D8BFF']])},
 over(c,g,A){c.fillStyle='#0E1215';for(let y=g.iy1-1.2;y>A.sb-4;y-=3.4)c.fillRect(g.ix0,y,g.ix1-g.ix0,1.3);A.surf(c,'#fff',1)},
 drop(c,g,A,d){c.fillStyle=lin(c,d.x-d.r,0,d.x+d.r,0,[[0,'#FF4FA3'],[1,'#3D8BFF']]);A.blob(c,d)},
 front(c,g){strokeBox(c,g,2,'#E8ECEF')},
 wm:{f:'Space Grotesk',w:300,t:.06,caps:1,fs:14},mc:'#111'};
const ORDER=['a1','a2','a3','a4','a5','b6','b7','b8','b9','b10'];
/* ---------------- the physics: flat water, fill, jump, splash, rest ---------------- */
class Anim{
 constructor(cv,sty,opt={}){this.cv=cv;this.st=STY[sty];this.mode=opt.mode||'logo';this.mono=opt.mono||'';this.bg=opt.bg||this.st.bg;this.word=opt.word||0;this.pd=opt.pad||0;
  this.W=cv.width;this.H=cv.height;this.s0=this.H/140;this.cx=this.W/this.s0/2;this.N=84;this.c=cv.getContext('2d');
  const tw=this.st.tw;const hw=40;this.g={tw,ox0:this.cx-hw,ox1:this.cx+hw,oy0:30,oy1:110,ix0:this.cx-hw+tw,ix1:this.cx+hw-tw,iy0:30+tw,iy1:110-tw};
  this.wordT=opt.wordT;this.text=opt.text||'';this.ex=opt.ex||null;this.sk0=(opt.ex&&opt.ex.sk)||1;this.F=.52;this.mo=Object.assign({r:4.6,hh:.36,T:1.3,damp:.9925,spl:3.2,np:10,vx:-5,dip:.35,jh:12,jw:1.4},this.st.mo||{},opt.mo||{});this.jumpT=opt.jumpT??{logo:2.0,pour:3.1,zoom:2.9,tilt:2.7,draw:3.0,stamp:2.4,horizon:3.7}[this.mode];this.tEnd=this.jumpT+(opt.tail??4.2);this.reset()}
 reset(){this.bp=0;this.seal=0;this.zp=0;this.t=0;this.h=new Float32Array(this.N);this.v=new Float32Array(this.N);this.drop=null;this.jet=null;this.parts=[];this.rips=[];this.fl={};this.fill=(['zoom','tilt','stamp','horizon'].includes(this.mode))?1:0;this.th=(this.mode==='tilt'||this.mode==='horizon')?-34*Math.PI/180:0;this.yo=this.mode==='stamp'?-120:0;this.dp=0;this.st_a=1;this.thv=0;this.pour=0;this.done=false;this.bub=null;this.sk=this.sk0}
 xi(i){return this.g.ix0+(this.g.ix1-this.g.ix0)*i/(this.N-1)}
 hAt(x){const g=this.g;const f=clamp((x-g.ix0)/(g.ix1-g.ix0))*(this.N-1);const i=Math.floor(f),j=Math.min(this.N-1,i+1),k=f-i;return this.h[i]*(1-k)+this.h[j]*k}
 get sb(){const g=this.g;return g.iy1-this.F*(g.iy1-g.iy0)*this.fill}
 surfAt(x){return this.sb-this.hAt(x)}
 step(dt){const g=this.g,N=this.N;this.t+=dt;const t=this.t;
  if(this.mode==='logo'){this.fill=eo((t-.55)/1.15);this.bp=eio(t/.5)}
  if(this.mode==='pour'){this.fill=eo((t-.7)/1.9);this.bp=eio((t-.1)/.5);this.pour=t<.7?0:t<2.5?1:clamp(1-(t-2.5)/.25);this.seal=eio((t-2.9)/.35)}
  if(this.mode==='zoom'){this.bp=1;this.zp=eio((t-.15)/2.3)}
  if(this.mode==='draw'){this.dp=eio(t/1.3);this.bp=1;this.fill=eo((t-1.5)/1.4)}
  if(this.mode==='stamp'){this.bp=1;const T0=.42;if(t<T0){this.yo=-120*(1-(t/T0)*(t/T0));this.st_a=clamp(t/.18)}else{const a=t-T0;this.yo=3.2*Math.exp(-a/.13)*Math.sin(a*30);this.st_a=1;if(!this.fl.s){this.fl.s=1;for(let i=0;i<N;i++){this.v[i]+=2.1*Math.cos(Math.PI*i/(N-1))+.5*Math.cos(3*Math.PI*i/(N-1))}}}}
  if(this.mode==='horizon'){this.bp=1;this.zp=eio((t-.1)/2.1);const a=Math.max(0,t-1.55);const th0=-34*Math.PI/180;const th=a<=0?th0:th0*Math.exp(-a/.42)*Math.cos(a*5.2);this.thv=(th-this.th)/dt;this.th=th;for(let i=0;i<N;i++){this.v[i]+=-this.thv*dt*.35*((i/(N-1))-.5)*2}}
  if(this.mode==='tilt'){this.bp=1;const a=Math.max(0,t-.35);const th0=-34*Math.PI/180;const th=a<=0?th0:th0*Math.exp(-a/.42)*Math.cos(a*5.2);this.thv=(th-this.th)/dt;this.th=th;
    for(let i=0;i<N;i++){this.v[i]+=-this.thv*dt*.35*((i/(N-1))-.5)*2}}
  if(this.mode==='logo'&&t>.6&&t<2.2){const k=1-this.fill;for(let i=0;i<N;i++)this.v[i]+=Math.sin(i*.3-t*9)*.015*k}
  if(this.mode==='pour'&&this.pour>0){const sx=this.sx();const i0=Math.round((sx-g.ix0)/(g.ix1-g.ix0)*(N-1));for(let i=-2;i<=2;i++){const j=i0+i;if(j>=0&&j<N)this.v[j]+=-.05*this.pour*(1-Math.abs(i)/3)+Math.sin(t*40+i)*.02*this.pour}}
  // droplet
  if(this.ex){const X=this.ex,ta=t-X.t0,N=this.N,cxm=(g.ix0+g.ix1)/2;this.bp=1;this.fill=X.kind==='seed'?Math.max(.06,eo((t-(this.fl.imp===undefined?1e9:this.fl.imp)-.15)/1.5)):1;
   if(X.kind==='seed'){if(ta>=0&&!this.fl.x){this.fl.x=1;this.drop={x:cxm,y:g.iy0+5,vx:0,vy:0,g:X.G||500,r:this.mo.r,age:0}}
    if(this.fl.imp!==undefined){const tt=t-this.fl.imp,i0=(N-1)/2,pos=tt*70,w=3.2,e=Math.exp(-tt*1.1);for(let i=0;i<N;i++){const d=Math.abs(i-i0)-pos;this.v[i]+=.012*e*Math.exp(-d*d/(2*w*w))}}}
   if(X.kind==='wave'){if(ta>=0&&!this.fl.x){this.fl.x=1;for(let i=0;i<N;i++)this.h[i]+=X.A*Math.exp(-((i-12)*(i-12))/32);for(let i=1;i<N-1;i++)this.v[i]=-.70*(this.h[i+1]-this.h[i-1])/2}
    if(ta>=X.tw&&!this.fl.w){this.fl.w=1;const x=g.ix1-4;this.drop={x,y:this.surfAt(x)-10,vx:-32,vy:-75,g:210,r:this.mo.r,age:0}}}
   if(X.kind==='birth'){const D=X.D,i0=Math.round(.55*(N-1));if(ta>=0&&ta<D){const u=eio(ta/D),A=X.A*u,sg=Math.max(2.2,6.5-4.3*u);for(let i=0;i<N;i++){const d=i-i0;if(Math.abs(d)<5*sg+2){this.h[i]=A*Math.exp(-d*d/(2*sg*sg));this.v[i]=0}}}
    if(ta>=D&&!this.fl.w){this.fl.w=1;const x=this.xi(i0);this.drop={x,y:this.surfAt(x)-1,vx:0,vy:-48,g:120,r:this.mo.r,age:0}}}
   if(X.kind==='split'){if(ta>=0&&!this.fl.x){this.fl.x=1;this.drop={x:cxm,y:this.surfAt(cxm)+1,vx:0,vy:-95,g:260,r:this.mo.r,age:0}}
    if(this.drop&&!this.fl.sp&&this.drop.vy>0){this.fl.sp=1;const d=this.drop;this.drop=null;[-X.vx,0,X.vx].forEach(vx=>this.parts.push({x:d.x+vx*.05,y:d.y,vx,vy:-6,g:260,a:4,r:this.mo.r*.62,sp:X.sk2||.5}))}}
   if(X.kind==='yin'){if(ta>=0&&!this.fl.x){this.fl.x=1;const y0=g.iy0+5;this.drop={x:cxm,y:y0,vx:0,vy:0,g:X.G,r:this.mo.r,age:0};this.fl.Tm=Math.sqrt(2*(this.sb-y0)/X.G);this.fl.yb=g.iy1-5}
    if(this.fl.Tm){const a=ta;this.bub=a<this.fl.Tm?{x:cxm,y:this.fl.yb-(this.fl.yb-this.sb)*Math.pow(a/this.fl.Tm,2),r:this.mo.r*1.3}:null}}}
  if(this.ex&&this.ex.kind==='story'){const X=this.ex,ta=t-X.t0,N=this.N,cx=(g.ix0+g.ix1)/2,i0=(N-1)/2;
   if(ta>=0&&ta<X.D){const u=eio(ta/X.D),A=X.A*u,sg=Math.max(2.4,7-4.6*u);for(let i=0;i<N;i++){const d=i-i0;if(Math.abs(d)<5*sg+2){this.h[i]=A*Math.exp(-d*d/(2*sg*sg));this.v[i]=0}}}
   if(ta>=X.D&&!this.fl.w){this.fl.w=1;this.fl.tip=this.surfAt(cx);this.drop={x:cx,y:this.fl.tip-1,vx:0,vy:0,g:0,r:this.mo.r,age:0,sx:.8,sy:1.25}}
   if(this.drop&&this.fl.w&&!this.fl.rel){const d=this.drop,ceil=g.iy0+d.r*1.1,yh=g.iy0+(this.sb-g.iy0)*.40,O=X.O;d.vy=0;d.g=0;d.vx=0;
    if(!d.ph){d.ph='launch';d.uy=-X.V0}
    if(d.ph==='launch'){d.y+=d.uy*dt;d.sx=.72;d.sy=1.45;d.x=cx;if(d.y<=ceil){d.y=g.iy0+d.r*.55+.2;d.ph='bump';d.pt=0}}
    else if(d.ph==='bump'){d.pt+=dt;d.sx=1.5;d.sy=.55;if(d.pt>.07){d.ph='spring';d.uy=X.rb;d.st=0;d.y=g.iy0+d.r*1.05}}
    else if(d.ph==='spring'){d.st+=dt;const ac=-X.K*(d.y-yh)-X.C*d.uy;d.uy+=ac*dt;d.y+=d.uy*dt;const xt=cx+X.Ax*.5*Math.sin(d.st*5)*Math.exp(-d.st/.7);d.x+=(xt-d.x)*Math.min(1,dt*6);
     const w=.2*Math.sin(d.st*26)*Math.exp(-d.st/.45),sv=Math.min(1,Math.abs(d.uy)/180)*.28;d.sy=1+sv+w;d.sx=1/d.sy;if(d.y<g.iy0+d.r*1.05){d.y=g.iy0+d.r*1.05;d.uy=Math.abs(d.uy)*.4}
     if(d.st>X.spring){d.ph='alive';d.at=0}}
    else if(d.ph==='alive'){d.at+=dt;const b=d.at,env=Math.min(1,b/.5);d.x=cx+X.Ax*env*(Math.sin(b*2*Math.PI*.33)*.7+Math.sin(b*2*Math.PI*.83+1)*.3);d.y=yh+X.Ay*env*(Math.sin(b*2*Math.PI*.55)*.7+Math.sin(b*2*Math.PI*1.3)*.3);const br=Math.sin(b*2*Math.PI*1.5)*.05;d.sx=1+br;d.sy=1-br;
     if(b>O&&(!X.open||X.go)){d.ph='ant';d.pt=0;d.x0=d.x;d.y0=d.y}}
    else if(d.ph==='ant'){d.pt+=dt;const q=eo(d.pt/X.ant);d.x=d.x0+(cx-d.x0)*q;d.y=d.y0-X.up*q;d.sx=1-.2*q+.04*Math.sin(d.pt*130)*q;d.sy=1+.35*q;if(d.pt>=X.ant){this.fl.rel=1;d.g=X.G;d.vy=0;d.vx=0;d.sx=1;d.sy=1}}}
   if(this.fl.imp!==undefined){const a=t-this.fl.imp;
    if(!this.fl.s2&&a>=.28){this.fl.s2=1;for(let i=0;i<N;i++)this.v[i]+=X.tilt*Math.cos(Math.PI*i/(N-1))+X.tilt*.45*Math.cos(2*Math.PI*i/(N-1))}
    this.fill=1+X.pump*Math.exp(-a/1.5)*Math.sin(2*Math.PI*.8*Math.max(0,a-.1));
    this.yo=X.sh*Math.exp(-a/.13)*Math.sin(a*42);
    this.mo.damp=a<X.hold?X.d1:X.d2}else this.mo.damp=X.d0}
  if(!this.ex&&t>=this.jumpT&&!this.fl.j){this.fl.j=1;const hh=(this.st.jump==='high'?.85:this.mo.hh)*(g.iy1-g.iy0),T=this.st.jump==='high'?1.6:this.mo.T;const gg=8*hh/(T*T);const xj=g.ix0+.6*(g.ix1-g.ix0);this.drop={x:xj,y:this.surfAt(xj)+2,vx:this.mo.vx,vy:-gg*T/2,g:gg,r:this.mo.r,age:0}}
  if(this.drop){const d=this.drop;d.age+=dt;d.vy+=d.g*dt;d.x+=d.vx*dt;d.y+=d.vy*dt;
   if(!d.hit&&d.vy>0&&d.y+d.r*.55>this.surfAt(d.x)&&d.age>.3){this.splash(d.x);d.hit=this.t;if(this.ex)this.fl.imp=this.t;d.vx=0;d.g=0}if(d.hit){d.vy*=.93;if(this.t-d.hit>.1)this.drop=null}}
  if(this.jet){const j=this.jet,tau=this.t-j.t0;if(tau>.4)this.jet=null;else if(tau>=.126&&!j.fd){j.fd=1;this.parts.push({x:j.x,y:this.surfAt(j.x)-j.H,vx:0,vy:-30,g:150,a:1.4,r:j.w*.9+.5})}}
  this.parts=this.parts.filter(p=>{p.vy+=p.g*dt;p.x+=p.vx*dt;p.y+=p.vy*dt;p.a-=dt;if(p.sp&&p.vy>0&&p.y>this.surfAt(p.x)){this.sk=p.sp;this.splash(p.x);this.sk=this.sk0;return false}return p.a>0&&!(p.vy>0&&p.y>this.surfAt(p.x))});
  // waves (1D water: neighbours pull, a little damping, always returns to flat)
  const h=this.h,v=this.v,c=.495,dm=this.mo.damp;for(let i=0;i<N;i++){const l=h[i?i-1:0],r=h[i<N-1?i+1:N-1];v[i]=(v[i]+c*(l+r-2*h[i])-.0035*h[i])*dm}for(let i=0;i<N;i++)h[i]+=v[i];
  if(t>this.tEnd||(this.fl.l&&t>this.fl.l+2.6&&this.mode!=='tilt'&&this.mode!=='horizon')){let m=0;for(let i=0;i<N;i++)m=Math.max(m,Math.abs(h[i]));if(m<.3||t>this.tEnd){h.fill(0);v.fill(0);this.th=0;this.fill=1;this.yo=0;this.done=true}}}
 splash(x){const N=this.N,g=this.g,k=N/56,mo=this.mo;this.fl.l=this.t;this.rips.push(this.t);const i0=(x-g.ix0)/(g.ix1-g.ix0)*(N-1),s1=2*Math.pow(1.5*k,2),s2=2*Math.pow(4*k,2);
  for(let i=0;i<N;i++){const d=i-i0,e=Math.exp(-d*d/s1);this.h[i]-=this.sk*(mo.spl*1.25*e+mo.spl*.35*Math.exp(-d*d/s2));this.v[i]-=this.sk*mo.dip*e}
  this.jet={t0:this.t+.09,x,H:mo.jh*this.sk,w:mo.jw};const sy=this.surfAt(x);const NP=mo.np;
  for(let q=0;q<NP;q++){const f=(q-(NP-1)/2)/((NP-1)/2||1);const a=-Math.PI/2+f*.95;const sp=26+((q*37)%9)*3.2+(1-Math.abs(f))*14;this.parts.push({x:x+f*1.6,y:sy-1,vx:Math.cos(a)*sp*.75,vy:Math.sin(a)*sp,g:150,a:.8,r:.8+((q*13)%4)*.28})}}
 sx(){return this.g.ix0+.34*(this.g.ix1-this.g.ix0)}
 final(){this.reset();this.t=99;this.fill=1;this.done=true;this.bp=1;this.seal=1;this.zp=1;this.th=0;this.yo=0;this.dp=1;this.st_a=1}
 seek(t){if(t>=this.tEnd+.5){this.final();return}this.reset();const dt=1/120;while(this.t<t-1e-9)this.step(dt)}
 /* drawing helpers handed to styles */
 surf(c,col,w,off=0,al=1){const g=this.g;c.save();c.globalAlpha=al;c.beginPath();for(let i=0;i<this.N;i++){const x=this.xi(i),y=this.sb-this.h[i]+off;i?c.lineTo(x,y):c.moveTo(x,y)}c.strokeStyle=col;c.lineWidth=w;c.stroke();c.restore()}
 blob(c,d){const sp=Math.hypot(d.vx||0,d.vy||0),k=Math.min(1,sp/150),r=d.r,tip=r*(1+(this.mo.st??1.7)*k),ph=Math.acos(r/tip);c.save();c.translate(d.x,d.y);if(d.sx)c.scale(d.sx,d.sy);c.rotate(Math.atan2(d.vy||0,d.vx||0));c.beginPath();c.moveTo(tip,0);c.lineTo(r*Math.cos(ph),r*Math.sin(ph));c.arc(0,0,r,ph,2*Math.PI-ph);c.closePath();c.fill();c.restore()}
 draw(){const c=this.c,g=this.g,s0=this.s0,st=this.st;c.setTransform(1,0,0,1,0,0);c.fillStyle=this.bg;c.fillRect(0,0,this.W,this.H);
  let fx=this.cx,fy=80,Z=1;
  if(this.mode==='zoom'||this.mode==='horizon'){const p=this.zp;Z=Math.pow(8,1-p);fy=this.sb*(1-p)+80*p;}
  const base=()=>{c.setTransform(1,0,0,1,0,0);c.translate(this.W/2,this.H/2);c.scale(s0*Z,s0*Z);c.translate(-fx,-fy+(this.yo||0))};
  base();const mono=this.mono;
  const wipe=(fn)=>{c.save();if(this.mode==='draw'&&this.dp<1){const p=this.dp,w=g.ox1-g.ox0,hh=g.oy1-g.oy0;const a=clamp(p/.3),b=clamp((p-.3)/.7);c.beginPath();c.rect(this.cx-w/2*a-2,g.oy1-12,w*a+4,14);c.rect(g.ox0-12,g.oy1-hh*b-2,28,hh*b+4);c.rect(g.ox1-16,g.oy1-hh*b-2,28,hh*b+4);c.clip()}else if(this.mode==='stamp'&&this.st_a<1){c.globalAlpha=this.st_a}else if(this.bp<1){c.beginPath();c.rect(g.ox0-20,g.oy1-(g.oy1-g.oy0+20)*this.bp,g.ox1-g.ox0+40,(g.oy1-g.oy0+20)*this.bp+10);c.clip()}fn();c.restore()};
  const tilt=this.mode==='tilt'||this.mode==='horizon';
  c.save();
  if(tilt){c.translate(this.cx,70);c.rotate(this.th);c.translate(-this.cx,-70)}
  if(!mono)wipe(()=>st.back(c,g,this));
  // liquid
  c.save();c.beginPath();c.rect(g.ix0,g.iy0,g.ix1-g.ix0,g.iy1-g.iy0);c.clip();
  if(tilt)base();
  if(this.fill>0.001||tilt){c.beginPath();const ex=tilt?40:0;c.moveTo(g.ix0-ex,g.iy1+ex);for(let i=0;i<this.N;i++){c.lineTo(this.xi(i),this.sb-this.h[i])}c.lineTo(g.ix1+ex,g.iy1+ex);c.closePath();
   c.fillStyle=mono?mono:st.fill(c,g,this);c.fill();if(!mono){c.save();c.clip();st.over(c,g,this);c.restore()}}
  c.restore();c.restore();base();
  // pour stream
  if(this.mode==='pour'&&this.pour>0){const sx=this.sx(),w=4*this.pour*(1+.12*Math.sin(this.t*30));c.fillStyle=mono||(st.fill(c,g,this));c.fillRect(sx-w/2,-60,w,this.surfAt(sx)+60)}
  if(this.jet){const j=this.jet,tau=this.t-j.t0;if(tau>=0&&tau<=.4){const u=tau/.4,hg=j.H*Math.sin(Math.PI*Math.pow(u,.6)),w=j.w*(1-u*.4),sy=this.surfAt(j.x)+1.5;c.save();c.fillStyle=mono||st.fill(c,g,this);c.beginPath();c.moveTo(j.x-w,sy);c.quadraticCurveTo(j.x-w*.4,sy-hg*.6,j.x,sy-hg);c.quadraticCurveTo(j.x+w*.4,sy-hg*.6,j.x+w,sy);c.closePath();c.fill();c.restore()}}
  if(this.bub){const b=this.bub;c.save();c.beginPath();c.rect(-1e3,this.surfAt(b.x)+.3,2e3,1e3);c.clip();c.fillStyle=this.bg;c.beginPath();c.arc(b.x,b.y,b.r,0,7);c.fill();c.restore()}
  // droplet and splash
  if(this.drop){c.save();if(this.drop.age<.42||this.drop.hit){c.beginPath();c.rect(-1e3,-1e3,2e3,this.surfAt(this.drop.x)+1e3);c.clip()}if(mono)c.fillStyle=mono;st.drop(c,g,this,this.drop);c.restore()}
  this.parts.forEach(p=>{c.save();c.globalAlpha=clamp(p.a*2);if(mono)c.fillStyle=mono;else st.drop(c,g,this,{x:p.x,y:p.y,r:p.r,vx:p.vx,vy:p.vy});c.restore()});
  // frame
  c.save();
  if(this.mode==='pour'&&this.seal<1){c.beginPath();c.rect(g.ox0-30,g.oy0+g.tw+.5,g.ox1-g.ox0+60,200);c.rect(g.ox0-30,g.oy0-30,(g.ox1-g.ox0+60)*this.seal,g.tw+30.5);c.clip()}
  if(tilt){c.translate(this.cx,70);c.rotate(this.th);c.translate(-this.cx,-70)}
  wipe(()=>{if(mono){c.fillStyle=mono;const t=Math.max(2.2,g.tw);c.fillRect(g.ox0,g.oy1-t,g.ox1-g.ox0,t);c.fillRect(g.ox0,g.oy0,t,g.oy1-g.oy0);c.fillRect(g.ox1-t,g.oy0,t,g.oy1-g.oy0);if(!st.open)c.fillRect(g.ox0,g.oy0,g.ox1-g.ox0,t)}else st.front(c,g,this)});
  c.restore();
  if(this.word){this.drawWord(c)}}
 drawWord(c){const w=this.st.wm,t=this.t,txt=this.text||(w.caps?'LIQUID':'Liquid');const col=this.st.light?'#111':'#F4F4F5';c.save();c.setTransform(1,0,0,1,0,0);const fs=w.fs*this.s0*.95;c.font=`${w.w} ${fs}px '${w.f}'`;c.textBaseline='alphabetic';c.fillStyle=col;
  const ls=w.t*fs;const ws=[...txt].map(ch=>c.measureText(ch).width+ls);const tot=ws.reduce((a,b)=>a+b,0)-ls;let x=this.W/2-tot/2;const y=(this.mode==='logo'?0:0)+this.s0*(122);
  const t0=this.wordT??this.jumpT+1.1;[...txt].forEach((ch,i)=>{const k=eo((t-t0-i*.07)/.6);c.globalAlpha=k;c.fillText(ch,x,y+(1-k)*this.s0*5);x+=ws[i]});c.restore()}
 play(done){this._done=done;this.stopped=false;let last=performance.now(),acc=0,fr=0,slow=0;this.reset();const run=n=>{if(this.stopped)return;const dm=n-last;acc+=Math.min(.05,dm/1000);last=n;fr++;if(fr>8&&fr<45&&dm>45)slow++;if(slow>6){this.abort('slow');return}while(acc>=1/120){this.step(1/120);acc-=1/120}this.draw();if(!this.done)requestAnimationFrame(run);else{this.stopped=true;done&&done('done')}};requestAnimationFrame(run)}
 abort(why){this.stopped=true;this._done&&this._done(why)}
 still(t){this.seek(t);this.draw()}
}
function mk(host,sty,px,opt={}){const cv=document.createElement('canvas');const r=PRINT?2:Math.min(2,window.devicePixelRatio||1);const w=opt.w||px,h=opt.h||px;cv.width=w*r;cv.height=h*r;cv.style.cssText=`width:${w}px;height:${h}px;display:block`;host.appendChild(cv);const a=new Anim(cv,sty,opt);return a}

const B={t0:.15,D:.9,A:11,V0:340,rb:65,K:160,C:7,spring:1.0,O:.4,Ax:10,Ay:3.5,ant:.22,up:4.5,G:2700,tilt:1,pump:.045,sh:2,sk:2.1,d0:.985,d1:.994,d2:.965,hold:1.2};
const VARIANTS={
 story:{ex:{kind:'story',t0:.9,D:1.5,A:13,V0:330,rb:70,K:150,C:6.5,spring:1.3,O:1.4,Ax:12,Ay:4,ant:.28,up:5,G:2600,tilt:1.1,pump:.05,sh:2.2,sk:2.2,d0:.985,d1:.9965,d2:.982,hold:2.6},tail:10.8,key:true},
 celebrate:{ex:{kind:'story',t0:.15,D:.55,A:10,V0:360,rb:60,K:170,C:8,spring:.55,O:.15,Ax:6,Ay:2,ant:.18,up:4,G:2800,tilt:.9,pump:.04,sh:1.8,sk:2.0,d0:.985,d1:.99,d2:.955,hold:.8},tail:3.3,key:true},
 wait:{ex:{...B,kind:'story',open:true},tail:600,key:false},
 idle:{ex:{...B,kind:'story',open:true,O:1e9},tail:3600,key:false}};
/* The ONLY places the droplet may appear. Anything else is refused. */
const PLACES={
 'reports-loading':'wait','sync-backup':'wait','end-of-day-close':'wait','import-export':'wait',
 'end-of-day-closed':'celebrate','backup-complete':'celebrate','import-complete':'celebrate',
 'empty-state':'idle','about-screen':'story'};
const MO={r:2.3,st:1.6,spl:3.0,dip:.5,np:12,jh:11,jw:1.1,ps:1.3,vx:0,damp:.985};
const BG='#121214';let cur=null;
function reduced(){if(root.LIQUID_DROPLET_OWN_MOTION)return false;/* Liquid: its own Animations switch decides (passed as calm) */try{return window.matchMedia('(prefers-reduced-motion: reduce)').matches}catch(e){return false}}
function still(host,o={}){o=o||{};host.innerHTML='';const a=mk(host,'a2',o.px||240,{bg:o.bg||BG,mono:o.mono||'',pad:1,word:o.word?1:0,wordT:0,text:o.text||''});a.still(2.3);return a}
/* play(host, {place, px, bg, mono, calm, onDone}) -> controller or null.
   controller.finish()  for 'wait' places: call when the work is done, the droplet then strikes and calms, then onDone('done').
   controller.stop()    remove it at once, leave the still logo. */
function play(host,o={}){const place=o.place,v=PLACES[place];
 if(!v){console.warn('LiquidDroplet: "'+place+'" is not an approved place. Refused.');return null}
 if(cur){cur.stop();cur=null}
 const px=o.px||200;
 if(o.calm||reduced()){still(host,{px,bg:o.bg,mono:o.mono});o.onDone&&setTimeout(()=>o.onDone('still'),0);return{finish(){o.onDone&&o.onDone('still')},stop(){},place}}
 host.innerHTML='';const V=VARIANTS[v],ex=Object.assign({},V.ex);
 const a=mk(host,'a2',px,{bg:o.bg||BG,mono:o.mono||'',pad:1,mo:MO,ex,jumpT:ex.t0,tail:V.tail});
 let ended=0,h=null;const end=why=>{if(ended)return;ended=1;if(why==='done'&&V.tail>=600&&!ex.go)why='timeout';if(h){removeEventListener('keydown',h);removeEventListener('pointerdown',h)}if(cur===c)cur=null;a.stopped=true;still(host,{px,bg:o.bg,mono:o.mono});o.onDone&&o.onDone(why)};
 a.still(0);a.play(end);
 const c={place,finish(){ex.go=true},stop(){a.stopped=true;end('stop')},anim:a};
 if(V.key&&o.skipOnKey!==false){h=()=>{a.abort('skip')};addEventListener('keydown',h);addEventListener('pointerdown',h)}
 cur=c;return c}
root.LiquidDroplet={play,still,PLACES,VARIANTS,_mk:mk,MO,/* Liquid: the logo's own droplet in each look (Charles, Dec 16) */_make:(host,v,o)=>{o=o||{};const V=VARIANTS[v];return mk(host,'a2',o.px||200,{bg:BG,pad:1,mo:MO,ex:Object.assign({},V.ex),jumpT:V.ex.t0,tail:V.tail})}};
})(window);
