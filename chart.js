'use strict';
globalThis.AtlasChart=(()=>{
  const colors=['#038779','#bd7218','#3159cd','#7e55b8','#aa5526'];
  const averages=['#cc7917','#8455c1','#008aa1'];
  const major=e=>!['support','resistance','expire'].includes(e.kind);
  const fmt=x=>x.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:x<1?7:2});
  const iso=t=>new Date(t).toISOString().slice(0,16).replace('T',' ');
  const clamp=(n,a,b)=>Math.max(a,Math.min(n,b));
  const fix=n=>Math.round(n*100)/100;
  const compact=v=>v>=1e9?(v/1e9).toFixed(1)+'B':v>=1e6?(v/1e6).toFixed(1)+'M':v>=1e3?(v/1e3).toFixed(1)+'K':String(+v.toFixed(2));
  function nearest(result,close){
    return ['l','h'].map(side=>result.zones.filter(z=>z.side===side)
      .sort((a,b)=>Math.abs(a.low+a.high-2*close)-Math.abs(b.low+b.high-2*close))[0]);
  }
  function draw({rows,result,focus,width,height,limit=64,line=false,format=fmt,timeLabel=iso,visible=[true,true,true,true,true],study,mini=false}){
    const mask=mini?'mini'+(draw.seq=(draw.seq||0)+1):'priceArea';
    const S=AtlasStudies,info=study||S.inspect(rows,result,{line}),session=info.line;
    const W=Math.max(250,Math.round(width)),H=Math.max(250,Math.round(height)),small=W<520;
    const end=rows.length-1,last=rows[end];
    const start=line?session.begin:Math.max(0,rows.length-limit),bars=rows.slice(start);
    const labelWidth=clamp(format(last.c).length*7.1+12,small?51:62,98);
    const left=line?labelWidth+2:10,right=W-(line?(small?55:65):labelWidth+5);
    const inner=right-left,step=inner/Math.max(bars.length,Math.min(limit,22)),gap=clamp(step*.14,.4,2);
    const x=i=>line?left+inner*session.pos[i]:left+(i-start+.5)*step;
    const at=px=>{
      if(!line)return clamp(start+Math.floor((px-left)/step),start,end);
      let a=start,b=end;
      while(a<b){const m=(a+b)>>1;if(px>(x(m)+x(m+1))/2)a=m+1;else b=m}
      return a;
    };
    const high=i=>line?rows[i].c:rows[i].h,low=i=>line?rows[i].c:rows[i].l;
    let hi=start,lo=start;
    for(let i=start+1;i<=end;i++){if(high(i)>high(hi))hi=i;if(low(i)<low(lo))lo=i}
    let topPrice=high(hi),bottomPrice=low(lo);
    const volumes=bars.some(b=>b.v!=null),vmax=Math.max(1e-12,...bars.map(b=>b.v||0));
    const top=13,bottom=H-(volumes?clamp(Math.round(H*.19),54,132)+37:32),vTop=bottom+12,vBase=H-25;
    if(line){
      const values=session.mean.filter(v=>v!=null),ref=session.base;
      const radius=Math.max(Math.max(topPrice,...values)-ref,ref-Math.min(bottomPrice,...values),ref*.0005)*1.14;
      topPrice=ref+radius;bottomPrice=ref-radius;
    }else{
      const span=topPrice-bottomPrice||last.c*.01;
      const pad=span*clamp(42/(bottom-top),.105,.27);
      topPrice+=pad;bottomPrice-=pad;
    }
    const y=p=>top+(topPrice-p)/(topPrice-bottomPrice)*(bottom-top);
    const live=y(last.c),tick='#64758d',grid='#e7ecf3',blue='#2463d2';
    const tone=up=>up?'var(--up)':'var(--down)';
    const candle=up=>up?'var(--candle-up)':'var(--candle-down)';
    const ink=tone(line?last.c>=session.base:last.c>=last.o);
    const path=(a,b,c,d,color,extra='')=>`<path d="M${fix(a)} ${fix(b)}L${fix(c)} ${fix(d)}" stroke="${color}" ${extra}/>`;
    const text=(a,b,label,color=tick,anchor='start',extra='')=>`<text x="${fix(a)}" y="${fix(b)}" fill="${color}" text-anchor="${anchor}" ${extra}>${label}</text>`;
    const box=(a,b,w,h,color,r=0,extra='')=>`<rect x="${fix(a)}" y="${fix(b)}" width="${fix(w)}" height="${fix(h)}" rx="${r}" fill="${color}" ${extra}/>`;
    const dot=(i,p,c,r=3)=>`<circle cx="${fix(x(i))}" cy="${fix(y(p))}" r="${r}" stroke="${c}" stroke-width="1.6" fill="white"/>`;
    const stroke=(points,c,w)=>`<polyline clip-path="url(#${mask})" points="${points.join(' ')}" stroke="${c}" fill="none" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"/>`;
    const point=(a,b)=>fix(a)+','+fix(b);
    let svg=`<svg viewBox="0 0 ${W} ${H}" font-size="${small?11:12}" xmlns="http://www.w3.org/2000/svg"><defs>`;
    svg+=`<clipPath id="${mask}">${box(left,top,inner,bottom-top,'white')}</clipPath>`;
    if(line)svg+=`<linearGradient id="dayShade" x2="0" y2="1"><stop stop-color="#559aff" stop-opacity=".23"/><stop offset="1" stop-color="#d9ecff" stop-opacity=".16"/></linearGradient>`;
    svg+='</defs>';
    const n=line?(H>=465?8:6):(H>=520?7:5);
    for(let j=0;j<=n;j++){
      const price=topPrice-j*(topPrice-bottomPrice)/n,h=y(price),middle=line&&j===n/2;
      svg+=path(left,h,right,h,middle?'#9aafcc':grid,middle?'stroke-dasharray="5 4"':'');
      const c=line&&!middle?tone(price>session.base):tick;
      if(Math.abs(h-live)>18)svg+=text(line?left-5:right+6,h+4,format(price),c,line?'end':'start');
      if(line&&Math.abs(h-live)>18)svg+=text(W-5,h+4,S.pct((price/session.base-1)*100),c,'end');
    }
    const timed=last.t-bars[0].t<86400000;
    const ids=[],slots=Math.min(bars.length,Math.max(2,Math.floor(inner/(small||!timed?122:103))+1));
    if(line){
      for(const [f,t] of session.ticks){
        if(small&&[.25,.75].includes(f)||!session.regular&&bars.length===1&&f!==0)continue;
        ids.push([left+inner*f,t]);
      }
    }else for(let u=0;u<slots;u++){
      const i=start+Math.round((end-start)*u/Math.max(1,slots-1)),s=timeLabel(rows[i].t);
      const label=timed?s.slice(11):last.t-bars[0].t<604800000?s.slice(5,16):s.slice(2,10);
      ids.push([x(i),label]);
    }
    for(const [j,[a,t]] of ids.entries()){
      svg+=path(a,top,a,volumes?vBase:bottom,grid);
      svg+=text(a,H-7,t,tick,j===0?'start':j===ids.length-1?'end':'middle');
    }
    focus??=result.events.findLast(major);
    const zones=nearest(result,last.c).filter(Boolean);
    if(focus&&visible[2]&&!zones.includes(focus.zone)&&focus.i>=start)zones.push(focus.zone);
    const levelTags=[];
    if(!line)for(const z of zones){
      const type=+(z.side==='h'),c=colors[type];
      if(!visible[type]||z.high<bottomPrice||z.low>topPrice)continue;
      const a=x(Math.max(z.at,start)),h=Math.max(top,y(z.high)),floor=Math.min(bottom,y(z.low));
      const active=result.zones.includes(z);
      const stop=active?right:Math.min(right,x(Math.max(start,focus.i))+step*.5);
      if(stop<=a)continue;
      svg+=box(a,h,stop-a,Math.max(1.5,floor-h),c+'18')+path(a,h,stop,h,c,'stroke-dasharray="4 4" opacity=".72"')
        +path(a,floor,stop,floor,c,'stroke-dasharray="4 4" opacity=".72"');
      for(const i of [z.a,z.b])if(i>=start&&y(rows[i][z.side])>=top&&y(rows[i][z.side])<=bottom)svg+=dot(i,rows[i][z.side],c);
      if(active&&!mini)levelTags.push({i:Math.max(z.at,start),price:type?z.high:z.low,name:type?'压力':'支撑',c,up:type});
    }
    if(volumes){
      svg+=path(left,vTop,right,vTop,grid)+path(left,vBase,right,vBase,grid);
      svg+=text(line?left-5:right+6,vTop+13,'VOL',tick,line?'end':'start');
      svg+=text(line?left-5:right+6,vTop+30,compact(vmax),tick,line?'end':'start');
    }
    const lines=[[],[],[]],curve=[],means=[],volBars=[];
    for(let i=start;i<=end;i++){
      const b=rows[i],a=x(i),rise=b.c>=b.o,c=candle(rise);
      const w=line?Math.max(.6,Math.min(5,inner/(session.regular?session.length:bars.length)*.71)):Math.max(1,Math.min(22,step-2*gap));
      if(line){
        curve.push(point(a,y(b.c)));
        if(session.mean[i]!=null)means.push(point(a,y(session.mean[i])));
      }else{
        const first=Math.min(y(b.o),y(b.c)),bh=Math.max(1.25,Math.abs(y(b.o)-y(b.c)));
        svg+=`<g opacity="${b.closed?1:.82}">`+path(a,y(b.h),a,y(b.l),c,'stroke-width="1.15"')
          +box(a-w/2,first,w,bh,c,.35,`stroke="${c}" stroke-width=".55"`)+'</g>';
        if(visible[3])for(const [k,len] of [5,10,20].entries()){
          const avg=S.average(rows,i,len);
          if(avg!=null)lines[k].push(point(a,y(avg)));
        }
      }
      if(b.v!=null){
        const height=(vBase-vTop-15)*b.v/vmax;
        const volUp=line&&i>start?b.c>=rows[i-1].c:rise;
        svg+=box(a-w/2,vBase-height,w,height,candle(volUp),.3,'opacity=".68"');
        if(!mini&&visible[4]!==false&&i>=20&&b.v>0){
          const mult=AtlasEngine.volume(rows,i);
          if(mult>=1.5)volBars.push({i,mult,height,fill:tone(volUp)});
        }
      }
    }
    if(line){
      svg+=`<polygon points="${point(x(start),bottom)} ${curve.join(' ')} ${point(x(end),bottom)}" fill="url(#dayShade)"/>`;
      svg+=stroke(curve,blue,1.85);
      if(visible[3]&&means.length)svg+=stroke(means,'#da8a14',1.7);
      svg+=dot(end,last.c,blue,3.2);
    }else if(visible[3])lines.forEach((v,k)=>{if(v.length)svg+=stroke(v,averages[k],mini?1.15:1.45)});
    svg+=path(left,live,right,live,line?blue:ink,'stroke-dasharray="3 4" stroke-opacity=".72"');
    const labelX=line?1:right+2;
    svg+=box(labelX,live-10,labelWidth,20,line?blue:ink,4)+text(labelX+labelWidth/2,live+4,format(last.c),'white','middle','font-weight="650"');
    if(line)svg+=text(W-5,live+4,S.pct((last.c/session.base-1)*100),ink,'end','font-weight="700"');
    const labels=[],{events}=result;
    function tag(i,p,name,c,above,kind,event=null,far=false){
      const a=x(i),v=y(p);
      if(i<start||v<top||v>bottom)return false;
      const width=clamp(12+[...name].reduce((n,ch)=>n+(ch.charCodeAt(0)>255?12:7),0),46,inner-2);
      const height=kind==='price'?18:22;
      for(const extra of [0,25,49]){
        for(const shift of [0,-.31,.31]){
          const l=clamp(a-width*(.5+shift),left+1,right-width-1),r=l+width;
          let edge=v;
          for(let k=at(l-3);k<=at(r+3);k++)edge=above?Math.min(edge,y(high(k))):Math.max(edge,y(low(k)));
          const h=above?edge-height-9-extra:edge+9+extra;
          if(h<1||h+height>bottom+8||!far&&Math.abs(h+height/2-v)>Math.min(105,(bottom-top)*.39))continue;
          if(labels.some(t=>t.l<r+4&&l<t.l+t.w+4&&t.h<h+height+3&&h<t.h+t.height+3))continue;
          const solid=kind==='event',border=kind==='live'?`stroke="${c}" stroke-dasharray="3 2"`:kind==='zone'?`stroke="${c}" stroke-opacity=".32"`:'';
          const aim=clamp(a,l+5,r-5);
          svg+=`<g data-kind="${kind}" ${event!=null?'data-event="'+event+'" style="cursor:pointer"':''}>`+
            path(a,v,aim,h+(above?height:0),c,'opacity=".65"')+dot(i,p,c,2.35)+
            box(l,h,width,height,solid?c:'white',4,border)+text(l+width/2,h+height/2+4,name,solid?'white':c,'middle','font-size="12" font-weight="600"')+'</g>';
          labels.push({l,h,w:width,height,i,kind});return true;
        }
      }
      return false;
    }
    if(!mini&&visible[4]!==false&&!last.closed){
      const above=y(last.c)>=(top+bottom)/2;
      const label='暂·'+info.title;
      const pin=up=>tag(end,up?high(end):low(end),label,'#a75a13',up,'live');
      // Prefer short leaders. Long stems are only used if candles occupy both nearby positions.
      if(!pin(above)&&!pin(!above))tag(end,above?high(end):low(end),label,'#a75a13',above,'live',null,true);
    }
    const markEvent=e=>{
      if(!e||e.i<start||labels.some(v=>v.i===e.i&&v.kind==='event'))return;
      const above=!['fail','down','hold','support'].includes(e.kind);
      const add=up=>tag(e.i,up?high(e.i):low(e.i),e.title,e===focus?blue:above?'#355989':'#7454a3',up,'event',events.indexOf(e));
      if(!add(above)&&e===focus)add(!above);
    };
    if(visible[2])markEvent(focus);
    if(!mini&&visible[4]!==false&&high(hi)>low(lo)){
      tag(hi,high(hi),'高 '+format(high(hi)),'#354965',true,'price');
      tag(lo,low(lo),'低 '+format(low(lo)),'#354965',false,'price');
    }
    for(const t of levelTags)tag(t.i,t.price,t.name+' '+format(t.price),t.c,t.up,'zone');
    if(visible[2])for(const e of events.filter(major).reverse()){
      if(labels.filter(l=>l.kind==='event').length>=(mini?2:line?2:small?3:6))break;
      markEvent(e);
    }
    if(!mini&&visible[4]!==false&&!line){
      let marked=0;
      for(let i=end-1;i>=Math.max(start,20)&&marked<(small?1:3);i--){
        if(labels.some(a=>Math.abs(x(a.i)-x(i))<48))continue;
        const f=S.average(rows,i,5)-S.average(rows,i,10),old=S.average(rows,i-1,5)-S.average(rows,i-1,10);
        const up=f>0&&old<=0,down=f<0&&old>=0;
        if(visible[3]&&(up||down)&&tag(i,up?low(i):high(i),up?'5穿10 ↑':'5穿10 ↓',tone(up),down,'ma'))marked++;
      }
    }
    const volumeLabels=[];
    for(const v of volBars.sort((a,b)=>(b.i===end)-(a.i===end)||b.mult-a.mult)){
      const a=clamp(x(v.i),left+25,right-25);
      if(volumeLabels.some(k=>Math.abs(k-a)<65))continue;
      svg+=text(a,vBase-v.height-3,v.mult.toFixed(1)+'×',v.fill,'middle','font-size="11.5" font-weight="600"');
      volumeLabels.push(a);if(volumeLabels.length>=(small?2:4))break;
    }
    svg+='<g class="guide" pointer-events="none"></g></svg>';
    const guide=i=>{
      if(i<start||i>end)return '';
      const a=x(i),v=y(rows[i].c);
      const guideStyle='stroke-dasharray="3 3"';
      const label=line?session.clock(i):timeLabel(rows[i].t).slice(5);
      const sz=line?52:96,mid=clamp(a,left+sz/2,right-sz/2);
      return path(a,top,a,vBase,'#435573',guideStyle)+path(left,v,right,v,'#435573',guideStyle)+
        dot(i,rows[i].c,blue,4)+box(mid-sz/2,H-23,sz,21,'#233554',4)+text(mid,H-8,label,'white','middle')+
        box(labelX,v-10,labelWidth,20,'#233554',4)+text(labelX+labelWidth/2,v+4,format(rows[i].c),'white','middle');
    };
    return {svg,x,y,at,guide,start,end,labels,top,bottom,left,right};
  }
  return {colors,averages,fmt,iso,nearest,draw,major,compact};
})();
