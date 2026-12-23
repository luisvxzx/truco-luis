/* Baralhos: desenha o verso, a frente e a marca da manilha de cada um em SVG e cria o
   estilo .card.d-<id>. O Clássico (id vazio) é o estilo .card da própria página.
   Verso e frente usam viewBox 88x124; a marca, 20x20. */
(function (root) {
  // sorteio com semente: o desenho sai sempre igual
  const rnd=s=>()=>((s=Math.imul(s^s>>>15,2246822519)+0x9e3779b9|0),((s^s>>>13)>>>0)/4294967296);
  const f=n=>+n.toFixed(1);
  const svg=(b,vb='0 0 88 124')=>`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" preserveAspectRatio="none">${b}</svg>`;
  const rot=(n,a,s)=>Array.from({length:n},(_,i)=>`<g transform="rotate(${f(i*360/n+a)})">${s}</g>`).join('');

  /* ---------- Azulejo ---------- */
  const AZ={k:'#17398f',m:'#5b86d6',w:'#f4f7fc',y:'#f2b632'};
  const rosette=()=>`<circle r="15.6" fill="${AZ.k}"/><circle r="13.4" fill="${AZ.w}"/>`+
    rot(8,0,`<path d="M0-12.6C3.6-9 3.2-5.5 0-3C-3.2-5.5-3.6-9 0-12.6Z" fill="${AZ.k}"/>`)+
    rot(8,22.5,`<circle cy="-10.6" r="1.3" fill="${AZ.m}"/>`)+`<circle r="4" fill="${AZ.w}"/><circle r="2.8" fill="${AZ.y}"/>`;
  const starTile=()=>rot(4,45,`<path d="M0-11.5C5-8.5 4.5-3 0 0C-4.5-3-5-8.5 0-11.5Z" fill="${AZ.m}"/><path d="M0-9C2-7 2-4 0-2C-2-4-2-7 0-9Z" fill="${AZ.w}"/>`)+
    rot(4,0,`<path d="M0-9.5L2.2-2.2L0 0L-2.2-2.2Z" fill="${AZ.k}"/>`)+`<circle r="2" fill="${AZ.y}"/>`;
  function azulejoBack(){
    let b=`<defs><g id="r">${rosette()}</g><g id="s">${starTile()}</g></defs><rect width="88" height="124" fill="${AZ.w}"/>`;
    const t=38,ox=6,oy=5;
    b+=`<clipPath id="c"><rect x="6" y="5" width="76" height="114" rx="8"/></clipPath><g clip-path="url(#c)">`;
    for(let x=0;x<=2;x++)for(let y=0;y<=3;y++)b+=`<use href="#r" x="${ox+x*t}" y="${oy+y*t}"/>`;
    for(let x=0;x<2;x++)for(let y=0;y<3;y++)b+=`<use href="#s" x="${ox+x*t+19}" y="${oy+y*t+19}"/>`;
    b+=`<path d="M44 5V119M6 43H82M6 81H82" stroke="#c4d2ec" stroke-width=".7"/></g>`;
    b+=`<rect x="6" y="5" width="76" height="114" rx="8" fill="none" stroke="${AZ.k}" stroke-width="2"/>`;
    return svg(b);
  }
  function azulejoFace(){
    return svg(`<rect width="88" height="124" fill="${AZ.w}"/><g transform="translate(88 124) scale(2.5)">${rosette()}</g><rect x="4" y="4" width="80" height="116" rx="13.5" fill="none" stroke="${AZ.k}" stroke-width="1.1"/>`);
  }

  /* ---------- Cordel ---------- */
  const CO={p:'#8ed6b2',k:'#15120f'};
  const cactus=`<path d="M-4.5 0L-5-16L-10-17C-14-18-15.5-21-15.3-26L-15-33C-14.5-36-10-36-9.6-33L-9.7-26.5C-9.6-24.5-8-24-5-24L-5.2-46C-5-52 5-52 5.2-46L5-31C8-31 9.5-31.5 9.6-34L9.7-41C10-44 14.5-44 15-41L15.2-33C15-27 13-24.5 9-24L5-23.5L4.5 0Z" fill="${CO.k}"/><path d="M-1.8-46L-2-30M-2-26L-1.8-5M1.8-44L1.7-20M1.9-15L1.7-4M-12.3-32L-12.4-24M12.3-40L12.4-32" stroke="${CO.p}" stroke-width="1.1" stroke-linecap="round"/>`;
  const sun=(face)=>rot(16,0,`<path d="M-2.7-13.2L${0}-22.5L2.7-13.2Z" fill="${CO.k}"/>`)+rot(16,11.25,`<path d="M0-14.5V-18" stroke="${CO.k}" stroke-width="1.1"/>`)+
    `<circle r="12" fill="${CO.k}"/>`+(face?`<circle r="10" fill="none" stroke="${CO.p}" stroke-width=".9"/><g fill="none" stroke="${CO.p}" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M-6.5-3Q-4-5.6-1.7-3.2M6.5-3Q4-5.6 1.7-3.2M0-2.5L-1.3 1.6H1.2M-5 3.6Q0 8.4 5 3.6"/></g><circle cx="-4" cy="-1.6" r="1.2" fill="${CO.p}"/><circle cx="4" cy="-1.6" r="1.2" fill="${CO.p}"/>`:'');
  function jag(x,y,w,h,seed,a=.9){const r=rnd(seed),p=[],s=6;const j=()=>(r()-.5)*a;
    for(let i=0;i<w;i+=s)p.push([x+i,y+j()]);for(let i=0;i<h;i+=s)p.push([x+w+j(),y+i]);for(let i=w;i>0;i-=s)p.push([x+i,y+h+j()]);for(let i=h;i>0;i-=s)p.push([x+j(),y+i]);
    return 'M'+p.map(q=>q.map(f).join(' ')).join('L')+'Z';}
  function gouges(seed,n,x0,x1,yf,y1){const r=rnd(seed);let d='';for(let i=0;i<n;i++){const x=x0+r()*(x1-x0),top=yf(x)+3.5,y=top+r()*(y1-top-3),l=3+r()*6;d+=`M${f(x)} ${f(y)}q${f(l/2)} ${f(-1.3+r())} ${f(l)} ${f(r()-.3)}`;}return `<path d="${d}" stroke="${CO.p}" stroke-width="1" fill="none" stroke-linecap="round"/>`;}
  function cordelBack(){
    let b=`<rect width="88" height="124" fill="${CO.p}"/><path fill-rule="evenodd" d="${jag(4.5,4.5,79,115,7)}${jag(8.5,8.5,71,107,9)}" fill="${CO.k}"/>`;
    b+=`<clipPath id="c"><rect x="8.5" y="8.5" width="71" height="107"/></clipPath><g clip-path="url(#c)">`;
    b+=`<g transform="translate(44 38) scale(1.08)">${sun(1)}</g>`;
    b+=`<path d="M12 60q4-2 9 0M66 62q5-2 9 0M13 14l5 3M75 14l-5 3" stroke="${CO.k}" stroke-width="1.3" fill="none" stroke-linecap="round"/>`;
    b+=`<path d="M8 96Q26 84 46 93T80 88V116H8Z" fill="${CO.k}"/>${gouges(21,26,9,74,x=>94-3*Math.sin((x-10)/14),114)}`;
    b+=`<g transform="translate(21 99) scale(.72)">${cactus}</g><g transform="translate(69 97) scale(.52)">${cactus}</g></g>`;
    return svg(b);
  }
  function cordelFace(){
    let b=`<rect width="88" height="124" fill="${CO.p}"/><path fill-rule="evenodd" d="${jag(4.5,4.5,79,115,3,.7)}${jag(6.3,6.3,75.4,111.4,5,.7)}" fill="${CO.k}"/>`;
    b+=`<clipPath id="c"><rect x="6" y="6" width="76" height="112" rx="10"/></clipPath><g clip-path="url(#c)"><path d="M44 118Q54 104 70 106T84 102V119H44Z" fill="${CO.k}"/>${gouges(5,9,56,78,()=>105,117)}<g transform="translate(66 108) scale(.98)">${cactus}</g></g>`;
    return svg(b);
  }

  /* ---------- Onça ---------- */
  const ON={g:'#eda92f',d:'#c97a16',k:'#17110b',e:'#c8e05a',w:'#fbeed0'};
  function rosetteSpot(x,y,r,R,ring=ON.k,core=ON.d){ // anel quebrado, irregular
    const n=3+(R()*2|0),a0=R()*6.28;let s=`<ellipse cx="${f(x)}" cy="${f(y)}" rx="${f(r*.72)}" ry="${f(r*.62)}" fill="${core}"/>`,d='';
    for(let i=0;i<n;i++){const a=a0+i*6.28/n,b=a+6.28/n*(.62+R()*.16),q=(t,k)=>`${f(x+Math.cos(t)*r*k)} ${f(y+Math.sin(t)*r*.88*k)}`;d+=`M${q(a,.85)}Q${q((a+b)/2,1.12)} ${q(b,.82)}`;}
    return s+`<path d="${d}" fill="none" stroke="${ring}" stroke-width="${f(r*.42)}" stroke-linecap="round"/>`+(r>5&&R()>.45?`<circle cx="${f(x+r*.1)}" cy="${f(y)}" r="${f(r*.14)}" fill="${ring}"/>`:'');
  }
  function oncaBack(){
    const R=rnd(77);let b=`<rect width="88" height="124" fill="${ON.g}"/>`,L='';
    // metade esquerda, espelhada
    for(const [x,y,r] of [[8,7,6.5],[23,4,5],[37,9,4.5],[16,21,6],[31,22,5],[5,35,6],[22,36,4.5],[37,34,3.2],[6,52,5],[3,68,5.5],[13,81,5.5],[4,94,6],[17,99,5.5],[7,112,6.5],[24,115,6],[38,120,4]])L+=rosetteSpot(x,y,r,R);
    // olho
    L+=`<path d="M12 57C17 48 30 47 38 63C30 69 18 68 12 57Z" fill="${ON.w}"/><path d="M13 58C18 48 31 49 40 66L43 84L38 71C29 72 17 69 13 58Z" fill="${ON.k}"/><path d="M16.5 58.5C21 52.5 29 53 34.5 64C28 67 20 65.5 16.5 58.5Z" fill="${ON.e}"/><ellipse cx="25.6" cy="59.6" rx="2.3" ry="5.2" fill="${ON.k}"/><circle cx="27.4" cy="57" r="1.2" fill="#fff"/>`;
    b+=`<path d="M44 78C30 80 25 92 28 101C31 110 39 111 44 107C49 111 57 110 60 101C63 92 58 80 44 78Z" fill="${ON.w}"/>`;
    b+=L+`<g transform="matrix(-1 0 0 1 88 0)">${L}</g>`;
    b+=`<path d="M34.5 82C38 79.5 50 79.5 53.5 82C53 88 48 92.5 44 93.5C40 92.5 35 88 34.5 82Z" fill="#b5493c"/><path d="M34.5 82C38 79.5 50 79.5 53.5 82C51 84 37 84 34.5 82Z" fill="#d9705c"/><path d="M44 93V99M44 99C41 104 35 104 32 100.5M44 99C47 104 53 104 56 100.5" fill="none" stroke="${ON.k}" stroke-width="2" stroke-linecap="round"/>`;
    for(const [x,y] of [[33,93],[36.5,96],[31.5,97]])b+=`<circle cx="${x}" cy="${y}" r=".9" fill="${ON.k}"/><circle cx="${88-x}" cy="${y}" r=".9" fill="${ON.k}"/>`;
    return svg(b);
  }
  function oncaFace(){
    const R=rnd(12);let b=`<rect width="88" height="124" fill="${ON.k}"/>`;
    for(const [x,y,r] of [[82,117,10],[63,119,7.5],[84,95,8],[67,101,6.5],[81,77,6],[50,121,4.5],[70,85,4.2],[84,62,4.2],[76,66,2.6],[55,108,3.2]])b+=rosetteSpot(x,y,r,R,ON.g,'#7a4a10');
    b+=`<rect x="1.2" y="1.2" width="85.6" height="121.6" rx="16.8" fill="none" stroke="${ON.g}" stroke-width="1.3"/>`;
    return svg(b);
  }

  /* ---------- Chita ---------- */
  const CH={r:'#d4142f',p:'#ff86ad',P:'#e8357a',w:'#fff3ea',y:'#ffc629',g:'#118a57',G:'#0a5f3f',b:'#1d4fc4'};
  const leaf=(x,y,a,s)=>`<g transform="translate(${x} ${y}) rotate(${a}) scale(${s})"><path d="M0 0C-9-6-9-17 0-26C9-17 9-6 0 0Z" fill="${CH.g}"/><path d="M0 0C9-6 9-17 0-26Z" fill="${CH.G}"/><path d="M0-2V-21M0-8L-4-12M0-14L-3-17" stroke="#8fe0a8" stroke-width=".9" fill="none"/></g>`;
  const flower=(x,y,s,a,n,c1,c2,c3)=>`<g transform="translate(${x} ${y}) rotate(${a}) scale(${s})">`+
    rot(n,0,`<path d="M0 0C-11-5-12-17-5-21C-3-22-1-20 0-18.5C1-20 3-22 5-21C12-17 11-5 0 0Z" fill="${c1}" stroke="${CH.w}" stroke-width="1"/>`)+
    rot(n,0,`<path d="M0-2C-4-6-4-11 0-15C4-11 4-6 0-2Z" fill="${c2}"/>`)+
    `<circle r="4.8" fill="${c3}"/>`+rot(7,0,`<circle cy="-3.1" r=".8" fill="${CH.r}"/>`)+`</g>`;
  const daisy=(x,y,s,c,k)=>`<g transform="translate(${x} ${y}) scale(${s})">${rot(8,0,`<ellipse cy="-6" rx="2.7" ry="4.5" fill="${c}"/>`)}<circle r="3" fill="${k}"/></g>`;
  function chitaBack(){
    let b=`<rect width="88" height="124" fill="${CH.r}"/>`;
    b+=leaf(30,46,-60,1)+leaf(58,40,40,1)+leaf(56,62,95,1.1)+leaf(30,74,-120,.95)+leaf(40,96,-20,1)+leaf(74,92,165,1)+leaf(18,102,190,.9)+leaf(8,20,20,.8)+leaf(80,22,-10,.7);
    b+=flower(41,40,1.15,10,5,CH.p,CH.P,CH.y)+flower(66,88,1,-20,5,CH.w,CH.p,CH.y)+flower(16,92,.85,30,5,CH.y,'#f58a1f',CH.w)+flower(84,54,.75,0,5,CH.y,'#f58a1f',CH.w)+flower(4,60,.7,15,5,CH.w,CH.p,CH.y)+flower(74,8,.75,25,5,CH.w,CH.p,CH.y)+flower(42,122,.8,8,5,CH.p,CH.P,CH.y)+flower(8,2,.7,0,5,CH.p,CH.P,CH.y);
    b+=daisy(42,70,.95,CH.b,CH.y)+daisy(40,7,.8,CH.b,CH.y)+daisy(14,34,.8,CH.b,CH.y)+daisy(82,112,.8,CH.b,CH.y)+daisy(17,117,.7,CH.b,CH.y);
    return svg(b);
  }
  function chitaFace(){
    return svg(`<rect width="88" height="124" fill="${CH.r}"/>`+leaf(66,92,-8,1)+leaf(58,108,-70,.95)+leaf(82,88,25,.9)+flower(74,107,1.25,8,5,CH.p,CH.P,CH.y)+daisy(83,76,.75,CH.b,CH.y)+daisy(50,119,.75,CH.w,CH.y));
  }

  // naipes 24x24, na ordem de Truco.SUITS: ♦ ♠ ♥ ♣
  const SUITS=[
   'M12 1.5C14.5 6 17.5 9.5 21 12C17.5 14.5 14.5 18 12 22.5C9.5 18 6.5 14.5 3 12C6.5 9.5 9.5 6 12 1.5Z',
   'M12 1.5C14 6 21.5 9.5 21.5 14.5C21.5 19.5 15.5 20.3 13.3 17.2C13.5 19.5 14.3 21.3 16 22.5H8C9.7 21.3 10.5 19.5 10.7 17.2C8.5 20.3 2.5 19.5 2.5 14.5C2.5 9.5 10 6 12 1.5Z',
   'M12 22C10 17.5 2 14 2 8C2 3.5 5.3 2 7.5 2C9.7 2 11.3 3.3 12 5.3C12.7 3.3 14.3 2 16.5 2C18.7 2 22 3.5 22 8C22 14 14 17.5 12 22Z',
   'M12 1.5A5 5 0 0 1 16.3 9A5 5 0 1 1 13.3 16.3C13.5 19 14.3 21.3 16 22.5H8C9.7 21.3 10.5 19 10.7 16.3A5 5 0 1 1 7.7 9A5 5 0 0 1 12 1.5Z'];

  const VB='-10 -10 20 20';
  const LIST=[
    {id:'',name:'Clássico'},
    {id:'azulejo',name:'Azulejo',font:'Yeseva One',ink:AZ.k,glow:'#6fa0ff',back:azulejoBack,face:azulejoFace,mark:()=>svg(`<g transform="scale(.62)">${rosette()}</g>`,VB)},
    {id:'cordel',name:'Cordel',font:'Alfa Slab One',ink:CO.k,glow:'#8ed6b2',back:cordelBack,face:cordelFace,mark:()=>svg(`<g transform="scale(.43)">${sun(0)}<circle r="6" fill="${CO.p}"/></g>`,VB)},
    {id:'onca',name:'Onça',font:'Bowlby One',ink:ON.g,glow:'#ffb93a',back:oncaBack,face:oncaFace,mark:()=>svg(`<path d="M-9.5 0C-5-7 5-7 9.5 0C5 7-5 7-9.5 0Z" fill="${ON.e}"/><ellipse rx="1.9" ry="4.7" fill="${ON.k}"/>`,VB)},
    {id:'chita',name:'Chita',font:'Chango',ink:CH.w,glow:'#ff6f9f',back:chitaBack,face:chitaFace,mark:()=>svg(flower(0,0,.44,0,5,CH.y,'#f58a1f',CH.w),VB)},
  ];
  const ids=new Set(LIST.map((d)=>d.id));

  const url=(s)=>`url("data:image/svg+xml,${encodeURIComponent(s)}")`;
  const css=(d)=>{const c=`.card.d-${d.id}`;return `
${c}{background:${url(d.face())} center/100% 100%;color:${d.ink};border:0}
${c} .rk{font-family:"${d.font}",Inter,sans-serif;font-weight:400;letter-spacing:0;line-height:1.35}
${c} .st svg{display:block;width:.92em;height:.92em;fill:currentColor}
${c}.back{background:${url(d.back())} center/100% 100%;border:0;box-shadow:0 8px 24px rgba(0,0,0,.6),0 0 0 1px rgba(0,0,0,.5)}
${c}.man:not(.sel):not(.drag){box-shadow:0 10px 30px rgba(0,0,0,.55),0 0 0 2px #000,0 0 0 4px ${d.glow},0 0 24px ${d.glow}}
${c}.man::after{width:24%;height:auto;aspect-ratio:1;border-radius:0;right:10%;top:8%;background:${url(d.mark())} center/contain no-repeat}
${c}.won.won{box-shadow:0 0 0 2px #000,0 0 0 4px var(--win)}`;};
  // No fim da página: precisa vencer os estilos .card que já estão nela.
  const style=document.createElement('style');
  style.textContent=LIST.filter((d)=>d.id).map(css).join('');
  document.body.appendChild(style);

  root.TrucoDecks={
    LIST,
    valid:(id)=>(ids.has(id)?id:''), // baralho desconhecido vira o Clássico
    suit:(s)=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${SUITS[s]}"/></svg>`,
  };
})(window);
