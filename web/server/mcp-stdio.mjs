import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {createMcpServer} from './mcp.mjs';
// Optional authenticated HTTP bridge for clients that only support stdio.
// The token is supplied by the owner in the client configuration, never logged.
try{
 if(process.env.FOURALL_AGENT_TOKEN){
  const [{Client},{StreamableHTTPClientTransport},{Server},{ListToolsRequestSchema,CallToolRequestSchema}]=await Promise.all([import('@modelcontextprotocol/sdk/client/index.js'),import('@modelcontextprotocol/sdk/client/streamableHttp.js'),import('@modelcontextprotocol/sdk/server/index.js'),import('@modelcontextprotocol/sdk/types.js')]);
  const url=new URL(process.env.FOURALL_MCP_URL||'https://4all.website:8443/api/mcp');if(url.href!=='https://4all.website:8443/api/mcp'||!/^[a-f0-9]{64}$/.test(process.env.FOURALL_AGENT_TOKEN))throw Error('AGENT_BRIDGE_CONFIG');
  const remote=new Client({name:'4all-owner-bridge',version:'1'});await remote.connect(new StreamableHTTPClientTransport(url,{requestInit:{headers:{Authorization:'Bearer '+process.env.FOURALL_AGENT_TOKEN}}}));
  const server=new Server({name:'4all',version:'0.1.0'},{capabilities:{tools:{}}});server.setRequestHandler(ListToolsRequestSchema,()=>remote.listTools());server.setRequestHandler(CallToolRequestSchema,request=>remote.callTool(request.params));await server.connect(new StdioServerTransport());process.on('SIGINT',()=>{void remote.close();void server.close();});
 }else{const server=createMcpServer();await server.connect(new StdioServerTransport());}
}catch{process.stderr.write('AGENT_BRIDGE_UNAVAILABLE\n');process.exitCode=1;}
