import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createMonitorMcpServer } from "./mcp-server.js";

const server = createMonitorMcpServer();
await server.connect(new StdioServerTransport());
