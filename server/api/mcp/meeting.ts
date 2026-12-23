import { defineHandler } from 'nitro/h3';
import { handleMcpMeeting } from '../../lib/meetings/mcp';

// /api/mcp/meeting：會議室 MCP 端點（只認 MCP_MEETING_TOKEN）。
export default defineHandler((event) => handleMcpMeeting(event.req, process.env));
