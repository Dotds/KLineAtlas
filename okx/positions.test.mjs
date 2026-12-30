import test from 'node:test';
import assert from 'node:assert/strict';
import {checkPermission,requireReadOnly} from './exchange.mjs';
import {call,positions,tool,snapshot} from './view.mjs';
const row={instType:'SWAP',instId:'TEST-USDT-SWAP',pos:'-1.30',posSide:'net',mgnMode:'isolated',ccy:'USDT',
           lever:'3',avgPx:'5.2',markPx:'5.0',upl:'0.26',posId:'private',uid:'private'};
const now='2025-02-03T00:00:00.000Z';
test('only authenticated live read-only account and exact permissions',()=>{
  const caps={readOnly:true,demo:false,hasAuth:true,moduleAvailability:{account:{status:'enabled'}}};
  requireReadOnly(caps);
  for(const bad of [{demo:true},{readOnly:false},{hasAuth:false},{moduleAvailability:{}}])
    assert.throws(()=>requireReadOnly({...caps,...bad}));
  checkPermission([{perm:'read_only'}]);
  for (const perm of ['read_only,trade','withdraw,read_only','unknown','read_only,foo','',undefined])
    assert.throws(()=>checkPermission([{perm}]));
  assert.throws(()=>checkPermission([]));
});
test('no arbitrary commands or parameters reach the account',async()=>{
  let calls=0;
  for (const q of [{name:'trade_place_order'},{name:'account_get_config'},{name:tool.name,arguments:{instType:'ANY'}},
          {name:tool.name,arguments:null},{name:tool.name,arguments:[]}]) {
    assert.equal((await call(q,()=>{calls++})).isError,true);
  }
  assert.equal(calls,0);
});
test('signed net, dual-side, zero and selected fields only',()=>{
  const result=positions('SWAP',[row,{...row,pos:'0.00'},{...row,pos:'3.4'},{...row,posSide:'short',pos:'1'},
                                    {...row,posSide:'long',pos:'4',upl:''}]);
  assert.deepEqual(result.map(p=>[p.side,p.contracts]),[['short','1.30'],['long','3.4'],['short','1'],['long','4']]);
  assert.equal(result[3].upl,null);
  assert(!JSON.stringify(result).includes('private'));
});
test('invalid data fail closed',()=>{
  for(const bad of [null,{},[{...row,instType:'FUTURES'}],[{...row,posSide:'bad'}],[{...row,pos:''}],
         [{...row,pos:'NaN'}],[{...row,markPx:'extra'}]]) assert.throws(()=>positions('SWAP',bad));
});
test('both endpoints independently checked and dated',async()=>{
  const seen=[];
  const snap=await snapshot(async type=>{
    seen.push(type);
    return {requestTime:now,data:type==='SWAP'?[]:[{...row,instId:'TEST-USDT-260327',instType:type}]};
  },now);
  assert.deepEqual(seen,['SWAP','FUTURES']);
  assert.equal(snap.positions.length,1);
  assert.deepEqual(snap.asOf,{SWAP:now,FUTURES:now});
});
test('upstream errors return neither partial positions nor raw exception text',async()=>{
  const result=await call({name:tool.name},run=>run(async type=>{
    if(type==='FUTURES') throw new Error('private');
    return {requestTime:now,data:[row]};
  },now));
  assert.deepEqual(result,{isError:true, content:[{type:'text',text:'UNAVAILABLE'}]});
});
