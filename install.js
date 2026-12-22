/* Puts the Jay Chugstein Collection on an Arduboy FX or FX-C over USB. By Jay Chugstein. SPDX-License-Identifier: MIT
   It talks to the Arduboy's own menu program (Mr.Blinky's Cathy3K) and only writes to the chip that holds the games.
   That menu program is never touched, so if this is cut short, you can always just run it again. */
/* The FX and the FX-C wire up that chip differently, so each gets its own copy of the games. tools/make-fx.py makes the FX one */
const SIZE=4194304,CARTS={
 'FX-C':{file:'collection.bin',sha:'bf73d500642f0151c2c6de74769fd974e99e7a4aaf918735ac9b94d5cdc55811'},
 'FX':{file:'collection-fx.bin',sha:'95d9a8f1a35b1d05d58a394f5f5948407533839b4869cd5cee7cfbf472439d53'}};
const BLOCK=65536,C=s=>s.charCodeAt(0),LOG=[];
/* [maker, the number while it's showing its menu, the number while it's playing a game] */
const KINDS=[[0x2341,0x0036,0x8036],[0x2A03,0x0036,0x8036],[0x2341,0x0037,0x8037],[0x2A03,0x0037,0x8037],[0x2341,0x0237,0x8237],[0x1B4F,0x9205,0x9206],[0x239A,0x000E,0x800E]];
const FILTERS=KINDS.flatMap(([v,a,b])=>[{usbVendorId:v,usbProductId:a},{usbVendorId:v,usbProductId:b}]);
const inMenu=p=>{const i=p.getInfo();return KINDS.some(k=>k[0]===i.usbVendorId&&k[1]===i.usbProductId)};
const wait=ms=>new Promise(r=>setTimeout(r,ms)),say=(...a)=>LOG.push(((performance.now()/1000).toFixed(1)+'s '+a.join(' ')).slice(0,300));
class Say extends Error{constructor(kind,msg){super(msg);this.kind=kind}}

/* a serial line you can ask for exactly so many bytes */
class Line{
 constructor(port){this.port=port;this.have=[];this.n=0;this.dead=false;this.wake=()=>{}}
 async open(){
  for(let k=0;;k++){try{await this.port.open({baudRate:57600,bufferSize:BLOCK});break}catch(e){say('open',e.message);if(k>7)throw new Say('busy','The computer wouldn\'t open the connection.');await wait(400)}}
  this.w=this.port.writable.getWriter();this.r=this.port.readable.getReader();
  this.pump=(async()=>{try{for(;;){const{value,done}=await this.r.read();if(done)break;this.have.push(value);this.n+=value.length;this.wake()}}catch(e){say('read',e.message)}this.dead=true;this.wake()})();
 }
 async get(n,ms=3000){
  const end=performance.now()+ms;
  while(this.n<n){
   const left=end-performance.now();
   if(this.dead)throw new Say('gone','The Arduboy disconnected.');if(left<=0)throw new Say('quiet','The Arduboy stopped answering.');
   let t;await Promise.race([new Promise(r=>this.wake=r),new Promise(r=>t=setTimeout(r,left))]);clearTimeout(t);
  }
  const all=new Uint8Array(this.n);let o=0;for(const b of this.have){all.set(b,o);o+=b.length}
  this.have=all.length>n?[all.slice(n)]:[];this.n=all.length-n;return all.slice(0,n);
 }
 async put(b,ms=15000){
  if(this.dead)throw new Say('gone','The Arduboy disconnected.');let t;
  try{await Promise.race([this.w.write(b instanceof Uint8Array?b:new Uint8Array(b)),new Promise((_,no)=>t=setTimeout(()=>no(new Say('quiet','The Arduboy stopped answering.')),ms))])}
  catch(e){throw e instanceof Say?e:new Say('gone','The Arduboy disconnected.')}finally{clearTimeout(t)}
 }
 async ask(b,n=1,ms){await this.put(b);return this.get(n,ms)}
 async close(){
  try{await Promise.race([this.r.cancel(),wait(500)])}catch(e){}try{this.r.releaseLock()}catch(e){}try{this.w.releaseLock()}catch(e){}
  try{await Promise.race([this.port.close(),wait(1000)])}catch(e){}
 }
}
const at=p=>[C('A'),p>>8,p&255];

async function getCart(kind,onPart){
 const CART=CARTS[kind],r=await fetch(CART.file+'?v='+CART.sha.slice(0,8));if(!r.ok)throw new Say('net','The games didn\'t download.');
 const rd=r.body.getReader(),out=new Uint8Array(SIZE);let n=0;
 for(;;){const{value,done}=await rd.read();if(done)break;if(n+value.length>SIZE)throw new Say('net','The games didn\'t download properly.');out.set(value,n);n+=value.length;onPart(n/SIZE)}
 const h=[...new Uint8Array(await crypto.subtle.digest('SHA-256',out))].map(b=>b.toString(16).padStart(2,'0')).join('');
 if(n!==SIZE||h!==CART.sha)throw new Say('net','The games didn\'t download properly.');return out;
}

/* It was playing a game. Opening it at this speed is the Arduboy's signal to go back to its menu */
async function toMenu(port){say('asking for the menu');try{await port.open({baudRate:1200});await port.close()}catch(e){say('menu',e.message)}await wait(1500)}

/* Which Arduboy is it? Its menu program has to use the chip too, so read that program and see which pin it uses.
   This only looks. Gives 'FX', 'FX-C' (the Mini is wired the same way) or null if it isn't clear */
async function which(L){
 await L.ask([C('A'),0x38,0]);const b=await L.ask([C('g'),0x10,0,C('F')],4096,5000),n={};   // the last 4K, where the menu program lives
 for(let i=0;i<4096;i+=2){const w=b[i]|b[i+1]<<8;if([0x9859,0x9A59,0x985A,0x9A5A,0x9872,0x9A72].includes(w))n[w]=(n[w]||0)+1}
 const d1=n[0x9859]&&n[0x9A59],d2=n[0x985A]&&n[0x9A5A],e2=n[0x9872]&&n[0x9A72];say('chip pins',JSON.stringify(n));
 if(d2&&!d1&&!e2)throw new Say('nofx','This one is wired differently from an Arduboy FX or FX-C, like some home-built ones, so the games wouldn\'t run on it.');
 return d1&&!d2&&!e2?'FX':e2&&!d1&&!d2?'FX-C':null;
}
/* say hello, and check it's an Arduboy with a games chip. Gives the open line and which Arduboy it is */
async function hello(port){
 const L=new Line(port);await L.open();
 try{
  /* is it an Arduboy with a games chip? */
  let v;try{v=String.fromCharCode(...await L.ask([C('V')],2))}catch(e){if(e.kind==='quiet')throw new Say('menu','It isn\'t on its menu.');throw e}
  say('menu program',v);if(!/^\d\d$/.test(v)||+v<13)throw new Say('nofx','This Arduboy doesn\'t have the chip that holds lots of games. It needs to be an Arduboy FX or FX-C.');
  const a=await L.ask([C('j')],3);await wait(300);const b=await L.ask([C('j')],3);say('chip',[...b].map(x=>x.toString(16)).join(' '));
  const bits=(b[2]>>4)*10+(b[2]&15)+6;                             // how big it is. Bigger chips count in their own way
  if(a.join()!==b.join()||[0,255].includes(b[0])||bits<22||bits>30)throw new Say('nofx','I couldn\'t find the chip that holds the games. It needs to be an Arduboy FX or FX-C.');
  await L.ask([C('x'),0xC0]);                                  // lights off, buttons off, so a press can't get in the way
  const kind=await which(L);say('it is',kind||'not sure');return{L,kind};
 }catch(e){await L.close();throw e}
}
async function putOn(L,cart,step){
 try{
  const N=SIZE/BLOCK;
  /* the first block, with the start screen, goes last, so the new menu only shows up once all the games behind it are there */
  for(let k=0;k<N;k++){
   const n=(k+1)%N,want=cart.subarray(n*BLOCK,(n+1)*BLOCK);
   for(let t=0;;t++){
    await L.ask(at(n*256));await L.put([C('B'),0,0,C('C')]);
    for(let o=0;o<BLOCK;o+=4096)await L.put(want.subarray(o,o+4096));
    await L.get(1,15000);await L.ask(at(n*256));
    const got=await L.ask([C('g'),0,0,C('C')],BLOCK,15000);let bad=0;for(let i=0;i<BLOCK;i++)bad+=got[i]!==want[i];
    if(!bad)break;say('block',n,'had',bad,'wrong bytes');if(t>2)throw new Say('bad','Some of it didn\'t copy properly.');
   }
   step((k+1)/N);
  }
  say('all copied and checked');return L;
 }catch(e){await L.close();throw e}
}
/* play the opener on the Arduboy's own screen. It's a treat, so if it can't, that's fine */
async function playOn(L,frames,each){
 try{
  const t0=performance.now(),N=frames.length/1024;let last=-1;
  while(last<N-1){
   const n=Math.min(N-1,Math.floor((performance.now()-t0)/33.3));if(n===last){await wait(4);continue}last=n;each(n);
   await L.ask(at(0),1,1000);await L.put([C('B'),4,0,C('D')]);await L.put(frames.subarray(n*1024,n*1024+1024));await L.get(1,1000);
  }
 }catch(e){say('opener',e.message)}
 try{await L.ask([C('x'),0x40],1,1000)}catch(e){}await L.close();
}
