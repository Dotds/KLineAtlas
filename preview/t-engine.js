/* Long-only reduction/re-entry observations. No orders, no intrabar confirmations. */
"use strict";
globalThis.TEngine = (() => {
  const lookback=24, horizon=16;
  const defaults=Object.freeze({fee:0.05, slip:0.03, min:0.20});
  function thresholds(sell, cfg=defaults) {
    if (![sell,cfg.fee,cfg.slip,cfg.min].every(Number.isFinite) ||
        sell<=0 || cfg.fee<0 || cfg.slip<0 || cfg.min<0 ||
        cfg.fee>1 || cfg.slip>2 || cfg.min>10) throw Error("请核对价格和成本参数");
    const k=(cfg.fee+cfg.slip)/100;
    return {
      rate:k,
      maxBuy:sell*(1-k-cfg.min/100)/(1+k),
      net:buy=>100*((1-k)-buy/sell*(1+k))
    };
  }

  // The candle being tested never participates in its own reference range.
  function pattern(rows,i) {
    const prior=rows.slice(i-lookback,i), b=rows[i], prev=rows[i-1];
    const high=Math.max(...prior.map(x=>x.h)), low=Math.min(...prior.map(x=>x.l));
    const atr=prior.slice(-14).reduce((acc,x,j)=>{
      const before=rows[i-15+j].c;
      return acc+Math.max(x.h-x.l,Math.abs(x.h-before),Math.abs(x.l-before));
    },0)/14;
    const pad=Math.min(atr*.35,(high-low)*.2);
    const upper=high-pad, lower=low+pad;
    const width=b.h-b.l, body=Math.abs(b.c-b.o);
    const top=b.h>=upper, bottom=b.l<=lower;
    const wickTop=b.h-Math.max(b.o,b.c), wickBottom=Math.min(b.o,b.c)-b.l;
    const red=b.c>b.o && b.c>prev.c, green=b.c<b.o && b.c<prev.c;
    const pressure=green && b.c<upper && wickTop>=width*.28 && wickTop>=body*.6;
    const support=red && b.c>lower && wickBottom>=width*.28 && wickBottom>=body*.6;
    let kind="wait", label="区间内整理", why="多空暂未在边界形成反转，等下一根收盘。";
    if (!(atr>0 && pad>0 && b.v>0 && width>0)) {
      kind="pause"; label="量价不足"; why="波动或成交量不足，暂停形态判断。";
    } else if (b.c>high || b.c<low) {
      kind="break"; label=b.c>high?"放弃追高":"支撑失守";
      why=b.c>high?"收盘突破前高，原压力已被越过。":"收盘跌破前低，支撑已失效，暂停接回。";
    } else if (top && bottom) {
      kind="pause"; label="双向穿越"; why="同一根柱触及两端，无法确认先后顺序。";
    } else if (top && pressure && b.c>lower) {
      kind="upper"; label="上影受阻"; why="多头试探压力后回落，收阴且低于前收，上影显示卖压。";
    } else if (bottom && support && b.c<upper) {
      kind="lower"; label="下影收复"; why="空头下探支撑后被拉回，收阳且高于前收，下影显示承接。";
    } else if (top) {
      label="试探压力"; why="价格触及上沿，尚未同时出现足够上影、收阴与回落。";
    } else if (bottom) {
      label="试探支撑"; why="价格触及下沿，尚未同时出现足够下影、收阳与收复。";
    }
    return {kind,label,why,high,low,upper,lower,atr,t:b.t,c:b.c,i};
  }
  function history(rows) {
    const fixed=rows.filter(b=>b.closed);
    if (fixed.length<60 || fixed.some((x,i)=>x!==rows[i])) throw Error("已收盘 K 线不足或不连续");
    const all=[];
    for (let i=lookback;i<fixed.length;i++) all.push(pattern(fixed,i));
    return {bars:fixed,point:all.at(-1),events:all.filter(x=>x.kind==="upper"||x.kind==="lower")};
  }
  // A mark is a manual record, never inferred from a candle or from a change in P/L.
  function analyse(data, cfg=defaults, mark=null) {
    const {rows,step,asOf}=data;
    if (!(step>0) || rows.some((b,i)=>i && b.t-rows[i-1].t!==step)) throw Error("K 线存在缺口");
    const {bars,point:p,events}=history(rows);
    if (asOf!==p.t+step) throw Error("收盘时点不一致");
    const sell=mark?.price??p.c, cost=thresholds(sell,cfg);
    const result={p,events,cost,asOf,step,net:cost.net(mark?p.c:p.lower)};
    const state=(kind,title,reason)=>({...result,kind,title,reason});
    if (mark) {
      if (![mark.at,mark.high,mark.low].every(Number.isFinite) || mark.high<=mark.low ||
          !Number.isFinite(mark.price) || mark.price<=0 || mark.step!==step ||
          mark.at<bars[0].t || mark.at>=asOf+step) return state("invalid","记录待核对","周期或时点不匹配，请核对减仓记录。");
      const since=bars.filter(b=>b.t+step>mark.at);
      const broken=since.find(b=>b.c<mark.low || b.c>mark.high);
      if (broken) return state("invalid","区间已失效",broken.c<mark.low?"记录后已有收盘跌破原支撑，停止接回提示。":"记录后已有收盘越过原压力，停止接回提示。");
      if (since.length>horizon) return state("invalid","本轮已过期","减仓后已超过 16 根收盘柱，请重新核对。");
      if (p.kind==="break" || p.kind==="pause") return state("pause","暂停接回",p.why);
      if (p.t<mark.at) return state("wait","等待完整收盘","仅从记录后的第一根完整 K 线开始确认接回。");
      if (p.kind!=="lower") return state("wait","等待接回形态",p.why);
      if (p.c>cost.maxBuy) return state("wait","净价差不足","虽有下影收复，按确认价估算仍未达到设定净价差。");
      return state("buy","接回观察","记录后出现下影收复，确认价已满足净价差门槛。仅核对原减仓部分。");
    }
    if (p.kind==="pause" || p.kind==="break") return state("pause",p.label,p.why);
    if (p.kind==="lower") return state("wait","支撑有承接","尚未记录减仓。下影收复只作观察，不提示加仓。");
    if (p.kind!=="upper") return state("wait","等待减仓形态",p.why);
    if (p.lower>cost.maxBuy) return state("wait","净价差不足","按确认价到支撑上沿估算，扣费后空间未达要求。");
    return state("sell","减仓观察","收盘确认上影受阻，到支撑上沿的估算净空间已达门槛。");
  }
  function fresh(data, now=Date.now()) {
    // Expire the previous decision immediately at the next close, even during API lag.
    return !!data && Number.isFinite(data.asOf) && data.asOf<=now && now<data.asOf+data.step &&
      Number.isFinite(data.fetched) && data.fetched<=now+1000 && now-data.fetched<65000;
  }
  return Object.freeze({lookback,horizon,defaults,thresholds,history,analyse,fresh});
})();
