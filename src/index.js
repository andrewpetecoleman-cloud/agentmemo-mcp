#!/usr/bin/env node
import 'dotenv/config';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const API_BASE = process.env.AGENTMEMO_API_URL || 'https://api.agentmemo.net';
const API_KEY = process.env.AGENTMEMO_API_KEY;

async function call(method, path, body) {
  const url = `${API_BASE}${path}`;
  const opts = {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': API_KEY,
    },
  };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(url, opts);
  return res.json();
}

const server = new Server(
  { name: 'agentmemo', version: '0.1.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'remember',
      description: 'Store a memory for later recall. Use this to persist information across sessions.',
      inputSchema: {
        type: 'object',
        properties: {
          content: { type: 'string', description: 'The information to remember' },
          namespace: { type: 'string', description: 'Optional namespace/category (default: "default")' },
          metadata: { type: 'object', description: 'Optional metadata tags' },
        },
        required: ['content'],
      },
    },
    {
      name: 'recall',
      description: 'Search stored memories by query. Returns the most relevant memories.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'What to search for' },
          namespace: { type: 'string', description: 'Optional namespace to search within' },
          limit: { type: 'number', description: 'Max results (default 10, max 50)' },
        },
        required: ['query'],
      },
    },
    {
      name: 'forget',
      description: 'Delete a stored memory by ID.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'The memory ID to delete' },
        },
        required: ['id'],
      },
    },
    {
      name: 'list_memories',
      description: 'List recent memories in a namespace.',
      inputSchema: {
        type: 'object',
        properties: {
          namespace: { type: 'string', description: 'Namespace to list (default: "default")' },
          limit: { type: 'number', description: 'Max results (default 20)' },
        },
      },
    },
    {
      name: 'request_approval',
      description: 'Ask a human to approve or reject an action. Returns an approval ID to poll.',
      inputSchema: {
        type: 'object',
        properties: {
          question: { type: 'string', description: 'The question or action to approve' },
          context: { type: 'string', description: 'Additional context for the human reviewer' },
          callback_url: { type: 'string', description: 'Optional URL to notify when decided' },
        },
        required: ['question'],
      },
    },
    {
      name: 'check_approval',
      description: 'Check the status of a human approval request.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'The approval ID to check' },
        },
        required: ['id'],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    let result;

    switch (name) {
      case 'remember':
        result = await call('POST', '/memories', args);
        return { content: [{ type: 'text', text: `Memory stored with ID: ${result.id}` }] };

      case 'recall': {
        const qs = new URLSearchParams({ q: args.query });
        if (args.namespace) qs.set('namespace', args.namespace);
        if (args.limit) qs.set('limit', args.limit);
        result = await call('GET', `/memories/search?${qs}`);
        if (!result.results?.length) {
          return { content: [{ type: 'text', text: 'No memories found for that query.' }] };
        }
        const text = result.results.map((r, i) =>
          `[${i + 1}] (id: ${r.id})\n${r.content}`
        ).join('\n\n');
        return { content: [{ type: 'text', text }] };
      }

      case 'forget':
        result = await call('DELETE', `/memories/${args.id}`);
        return { content: [{ type: 'text', text: result.deleted ? `Memory ${args.id} deleted.` : 'Memory not found.' }] };

      case 'list_memories': {
        const qs = new URLSearchParams();
        if (args.namespace) qs.set('namespace', args.namespace);
        if (args.limit) qs.set('limit', args.limit);
        result = await call('GET', `/memories?${qs}`);
        if (!result.memories?.length) {
          return { content: [{ type: 'text', text: 'No memories found.' }] };
        }
        const text = result.memories.map((r, i) =>
          `[${i + 1}] (id: ${r.id}, ${r.created_at})\n${r.content}`
        ).join('\n\n');
        return { content: [{ type: 'text', text }] };
      }

      case 'request_approval':
        result = await call('POST', '/approve', args);
        return {
          content: [{
            type: 'text',
            text: `Approval request submitted (ID: ${result.id}). Status: pending.\nPoll with check_approval("${result.id}") to see the human's decision.`,
          }],
        };

      case 'check_approval':
        result = await call('GET', `/approve/${args.id}`);
        return {
          content: [{
            type: 'text',
            text: `Approval ${result.id}: ${result.status}${result.decision ? ` (${result.decision})` : ''}`,
          }],
        };

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (err) {
    return { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
