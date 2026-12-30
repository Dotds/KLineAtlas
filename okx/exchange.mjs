import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {homedir} from 'node:os';
const require = createRequire(import.meta.url);
export const sdk = name => require('@modelcontextprotocol/sdk/' + name + '.js');
const { Client } = sdk('client/index');
const { StdioClientTransport } = sdk('client/stdio');
const path = relative => fileURLToPath(new URL(relative, import.meta.url));
const upstream = path('./node_modules/@okx_ai/okx-trade-mcp/dist/index.js');
const home = homedir();

export class ReadError extends Error {}
export function requireReadOnly(snapshot) {
  if (snapshot?.readOnly !== true || snapshot?.hasAuth !== true || snapshot?.demo !== false ||
      snapshot?.moduleAvailability?.account?.status !== 'enabled') throw new ReadError('CLIENT_SCOPE');
}
export function checkPermission(data) {
  if (!Array.isArray(data) || data.length !== 1 || typeof data[0]?.perm !== 'string')
    throw new ReadError('PERMISSION_UNCONFIRMED');
  const perms = data[0].perm.split(',').map(x => x.trim());
  if (perms.includes('trade') || perms.includes('withdraw')) throw new ReadError('KEY_HAS_WRITE_PERMISSION');
  if (perms.length !== 1 || perms[0] !== 'read_only') throw new ReadError('PERMISSION_UNCONFIRMED');
}
export async function readAccount(collect) {
  const valid = spawnSync('python3.12', ['-I',path('profile.py')], {stdio:'ignore', env:{HOME:home,PATH:process.env.PATH}});
  if (valid.status !== 0) throw new ReadError('PROFILE_CHECK_FAILED');
  const client = new Client({name:'my-position-reader', version:'1.0.0'});
  const session = new StdioClientTransport({
    command:'/usr/bin/env', args:['-i','HOME='+home,'PATH=/usr/bin:/bin',
      'OKX_UPDATE_CHECK=false',
      process.execPath,upstream,'--profile','readonly','--modules','account','--read-only','--no-log'],
    stderr:'ignore'
  });
  async function read(name,args = {}) {
    const result=await client.callTool({name,arguments:args});
    const response=result.structuredContent ?? JSON.parse(result.content[0].text);
    if (result.isError || response.ok !== true) {
      const code = String(response.code ?? '');
      throw new ReadError(/^\d{3,8}$/.test(code) ? 'OKX_'+code :
        /network|connect|timed? ?out|fetch|socket/i.test(response.message||'') ? 'NETWORK' : 'REQUEST_FAILED');
    }
    requireReadOnly(response.capabilities);
    return response.data;
  }
  try {
    await client.connect(session);
    requireReadOnly((await read('system_get_capabilities')).capabilities);
    const cfg=await read('account_get_config');
    checkPermission(cfg.data);
    return await collect(async type => {
      if (type!=='SWAP' && type!=='FUTURES') throw new ReadError('BAD_TYPE');
      return read('account_get_positions',{instType:type});
    },cfg.requestTime);
  } finally {await client.close()}
}
