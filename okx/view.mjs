import {readAccount, ReadError} from './exchange.mjs';

const name = 'get_contract_positions';
export const tool = {
  name,
  description:'查询当前配置的 OKX 实盘只读账户中全部非零永续和交割合约持仓，数量单位为张。',
  annotations:{readOnlyHint:true, destructiveHint:false, idempotentHint:true, openWorldHint:true},
  inputSchema:{type:'object', properties:{}, additionalProperties:false}
};
function invalid() { throw new ReadError('INVALID_RESPONSE'); }

function decimal(v, required=false) {
  if (!required && (v == null || v === '')) return null;
  if (typeof v !== 'string' || !/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(v) || !Number.isFinite(Number(v))) invalid();
  if (Number(v) === 0 && /[1-9]/.test(v.split(/e/i)[0])) invalid();
  return v;
}
function timestamp(value) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return new Date(value).toISOString();
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(Z|[+-]\d\d:\d\d)$/.test(value)
      || !Number.isFinite(Date.parse(value))) invalid();
  return new Date(value).toISOString();
}
export function positions(type, data) {
  if (!Array.isArray(data) || !['SWAP','FUTURES'].includes(type)) invalid();
  const list=[];
  for (const row of data) {
    if (row?.instType !== type || typeof row.instId !== 'string' || !/^[A-Z0-9._-]+$/i.test(row.instId)) invalid();
    const quantity=decimal(row.pos,true);
    if (Number(quantity) === 0) continue;
    if (!['net','long','short'].includes(row.posSide) || !['isolated','cross'].includes(row.mgnMode)
        || typeof row.ccy !== 'string' || !/^[A-Z0-9._-]+$/i.test(row.ccy)) invalid();
    const side = row.posSide === 'net' ? (Number(quantity) < 0 ? 'short' : 'long') : row.posSide;
    list.push({
      instType:type, instId:row.instId, side, contracts:quantity.replace(/^-/,''), mgnMode:row.mgnMode,
      lever:decimal(row.lever), avgPx:decimal(row.avgPx), markPx:decimal(row.markPx),
      upl:decimal(row.upl), ccy:row.ccy
    });
  }
  return list;
}
export async function snapshot(get,checked) {
  const result = {readOnly:true, demo:false, checkedAt:timestamp(checked),asOf:{},positions:[]};
  for (const type of ['SWAP','FUTURES']) {
    const page=await get(type);
    result.asOf[type]=timestamp(page?.requestTime);
    result.positions.push(...positions(type,page?.data));
  }
  return result;
}
export async function call(params, reader=readAccount) {
  try {
    const args=params.arguments === undefined ? {} : params.arguments;
    if (params.name !== name || !args || typeof args!=='object' || Array.isArray(args) || Object.keys(args).length)
      throw new ReadError('BAD_REQUEST');
    const result = await reader(snapshot);
    return {content:[{type:'text',text:JSON.stringify(result)}]};
  } catch(e) {
    return {isError:true,content:[{type:'text',text:e instanceof ReadError ? e.message : 'UNAVAILABLE'}]};
  }
}
