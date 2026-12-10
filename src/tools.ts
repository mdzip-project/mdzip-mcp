// The library entry, published as `@mdzip/mcp-server/tools` (dist/tools.js).
// Programs that want MDZip's MCP tools without starting the stdio server, such as
// the MDZip VS Code extension's chat tools, import them from here.
//
//   const { listTools, callTool, toToolErrorResult } = require('@mdzip/mcp-server/tools');
//   const tools = listTools({ readOnly: false });
//   try {
//     result = await callTool('mdz_review_document', { archivePath }, { roots: [] });
//   } catch (error) {
//     result = toToolErrorResult('mdz_review_document', error);
//   }

import { version as packageVersion } from '../package.json';

/** The package version, which the MCP server reports. */
export const version: string = packageVersion;

// The tool set as the server offers it: mdz_find_archives, folder search, roots, read-only and size limits.
export { listTools, callTool, isReadOnlyTool, type AnnotatedTool, type ServerToolOptions, type ToolOptions } from './serverTools';

// The archive tools alone, without the server's checks.
export {
  TOOL_DEFINITIONS,
  handleToolCall,
  toToolErrorResult,
  MdzToolError,
  type ToolArgs,
  type ToolContent,
  type ToolDefinition,
  type ToolResult,
} from './mdzToolHandlers';
export { FIND_ARCHIVES_DEFINITION, FIND_ARCHIVES_TOOL } from './discovery';

// What the stdio server sets up before it connects.
export { createMdzMcpServer } from './server';
export { resolveRoots, serverInstructions } from './roots';
export { configureLimits, maxUncompressedBytes, DEFAULT_MAX_FILE_MB } from './limits';
