import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { toToolErrorResult, type ToolArgs } from './mdzToolHandlers';
import { version } from '../package.json';
import { serverInstructions } from './roots';
import { callTool, listTools, type ServerToolOptions } from './serverTools';

/**
 * The MDZip MCP server, not yet connected to a transport. The stdio entry point
 * (mdzMcpServer.ts) connects it to stdin/stdout; a program using the library
 * (`@mdzip/mcp-server/tools`) can connect it to any MCP transport.
 *
 * The server is created after --root is read, so its instructions can name the
 * allowed folders.
 */
export function createMdzMcpServer(options: Partial<ServerToolOptions> = {}): Server {
  const resolved: ServerToolOptions = { roots: options.roots ?? [], readOnly: options.readOnly ?? false };
  const instructions = serverInstructions(resolved.roots, resolved.readOnly);
  const server = new Server(
    {
      name: 'mdzip-mcp',
      version,
    },
    {
      capabilities: {
        tools: {},
      },
      ...(instructions ? { instructions } : {}),
    }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return { tools: listTools(resolved) };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;

    try {
      return await callTool(name, args as ToolArgs, resolved);
    } catch (error) {
      return toToolErrorResult(name, error);
    }
  });

  return server;
}
