import {sdk} from './exchange.mjs';
import {tool,call} from './view.mjs';
const {Server}=sdk('server/index');
const {StdioServerTransport}=sdk('server/stdio');
const {ListToolsRequestSchema, CallToolRequestSchema}=sdk('types');
const server = new Server({name:'okx-positions', version:'1.0.0'}, {capabilities:{tools:{}}});
server.setRequestHandler(ListToolsRequestSchema,async()=>({tools:[tool]}));
server.setRequestHandler(CallToolRequestSchema, async req=>call(req.params));
try {await server.connect(new StdioServerTransport())} catch {process.exitCode=1}
