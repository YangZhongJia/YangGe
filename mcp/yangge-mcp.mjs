#!/usr/bin/env node
'use strict';

// 阳鸽（YangGe）本地接口 MCP stdio server（Node 16+，零依赖）
// JSON-RPC 2.0：按行读 stdin，按行写 stdout；日志只允许写 stderr。

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
import { URLSearchParams } from 'node:url';

const APP_NAME = '阳鸽';
const API_HOST = '127.0.0.1';
const DEFAULT_TIMEOUT_MS = 10000;
const SERVER_NAME = 'yangge-mcp';
const SERVER_VERSION = '1.0.0';
const DEFAULT_PROTOCOL_VERSION = '2024-11-05';
const DEFAULT_EVENTS_TIMEOUT = 25;

class GatewayError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'GatewayError';
    this.code = code;
  }
}

class ToolError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ToolError';
    this.code = code;
  }
}

function resolveRuntimeFile() {
  const explicit = process.env.YANGGE_LOCAL_API_FILE;
  if (typeof explicit === 'string' && explicit.trim().length > 0) {
    return explicit.trim();
  }
  const pantry = process.env.PANTRY_USER_DATA;
  if (typeof pantry === 'string' && pantry.trim().length > 0) {
    return path.join(pantry.trim(), 'local-api.json');
  }
  if (process.platform === 'win32') {
    const appData =
      typeof process.env.APPDATA === 'string' && process.env.APPDATA.trim().length > 0
        ? process.env.APPDATA.trim()
        : path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, APP_NAME, 'local-api.json');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', APP_NAME, 'local-api.json');
  }
  const xdg =
    typeof process.env.XDG_CONFIG_HOME === 'string' && process.env.XDG_CONFIG_HOME.trim().length > 0
      ? process.env.XDG_CONFIG_HOME.trim()
      : path.join(os.homedir(), '.config');
  return path.join(xdg, APP_NAME, 'local-api.json');
}

function readRuntime() {
  const file = resolveRuntimeFile();
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw new GatewayError(
        'E_RUNTIME_NOT_FOUND',
        `未找到阳鸽本地接口运行时文件：${file}。请确认阳鸽正在运行，并已在 设置 → 通用 → 本地 MCP / Agent 接口 中开启。`
      );
    }
    throw new GatewayError(
      'E_RUNTIME_READ',
      `读取运行时文件失败：${file}（${(err && err.code) || 'unknown'}）。请确认当前用户有权限访问该文件。`
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new GatewayError(
      'E_RUNTIME_INVALID',
      `运行时文件不是合法 JSON：${file}。请重启阳鸽以重新写入该文件。`
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new GatewayError('E_RUNTIME_INVALID', `运行时文件内容格式无效：${file}。请重启阳鸽以重新写入该文件。`);
  }
  const port = parsed.port;
  const token = parsed.token;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new GatewayError('E_RUNTIME_INVALID', `运行时文件中的 port 无效：${file}。请重启阳鸽以重新写入该文件。`);
  }
  if (typeof token !== 'string' || token.length === 0) {
    throw new GatewayError('E_RUNTIME_INVALID', `运行时文件中的 token 无效：${file}。请重启阳鸽以重新写入该文件。`);
  }
  return { file, port, token };
}

function mapNetworkError(err, runtime) {
  const code = (err && err.code) || '';
  const msg = (err && err.message) || String(err);
  if (
    code === 'ECONNREFUSED' ||
    code === 'ECONNRESET' ||
    code === 'EHOSTUNREACH' ||
    code === 'ENETUNREACH' ||
    code === 'EPIPE' ||
    code === 'ETIMEDOUT' ||
    code === 'EAI_AGAIN' ||
    msg === 'timeout'
  ) {
    return new GatewayError(
      'E_GATEWAY_UNREACHABLE',
      `无法连接阳鸽本地接口（${API_HOST}:${runtime.port}，${code || msg}）。请确认阳鸽正在运行且已开启 设置 → 通用 → 本地 MCP / Agent 接口。`
    );
  }
  return new GatewayError(
    'E_GATEWAY_UNREACHABLE',
    `连接阳鸽本地接口失败（${code || msg}）。请确认阳鸽正在运行且本地接口已开启。`
  );
}

function httpJson(runtime, method, pathWithQuery, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = {
      Authorization: `Bearer ${runtime.token}`,
      Accept: 'application/json'
    };
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }
    const req = http.request(
      {
        host: API_HOST,
        port: runtime.port,
        path: pathWithQuery,
        method,
        headers
      },
      (res) => {
        const chunks = [];
        res.on('aborted', () => {
          const abortedErr = new Error('response aborted');
          abortedErr.code = 'ECONNRESET';
          reject(mapNetworkError(abortedErr, runtime));
        });
        res.on('error', (err) => reject(mapNetworkError(err, runtime)));
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          const status = res.statusCode || 0;
          let parsed = null;
          if (raw.trim().length > 0) {
            try {
              parsed = JSON.parse(raw);
            } catch (err) {
              parsed = null;
            }
          }
          const isObj = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed);
          if (status < 200 || status >= 300) {
            if (isObj && parsed.ok === false) {
              const apiErr =
                parsed.error && typeof parsed.error === 'object' && !Array.isArray(parsed.error)
                  ? parsed.error
                  : {};
              const code =
                typeof apiErr.code === 'string' && apiErr.code.length > 0
                  ? apiErr.code
                  : `E_HTTP_${status}`;
              const message =
                typeof apiErr.message === 'string' && apiErr.message.length > 0
                  ? apiErr.message
                  : `本地接口返回错误（HTTP ${status}）`;
              reject(new GatewayError(code, message));
              return;
            }
            if (status === 401 || status === 403) {
              reject(
                new GatewayError(
                  'E_AUTH',
                  `本地接口鉴权失败（HTTP ${status}）。请确认运行时文件中的 token 有效，必要时重启阳鸽。`
                )
              );
              return;
            }
            if (status === 404) {
              reject(
                new GatewayError('E_NOT_FOUND', `本地接口路径不存在（HTTP 404）：${method} ${pathWithQuery}`)
              );
              return;
            }
            if (status === 400) {
              reject(new GatewayError('E_BAD_REQUEST', '本地接口拒绝了请求（HTTP 400）'));
              return;
            }
            if (status >= 500) {
              reject(new GatewayError('E_GATEWAY', `阳鸽本地接口内部错误（HTTP ${status}）`));
              return;
            }
            reject(new GatewayError(`E_HTTP_${status}`, `本地接口返回错误（HTTP ${status}）`));
            return;
          }
          if (isObj && parsed.ok === true) {
            resolve(parsed.data);
            return;
          }
          if (isObj && parsed.ok === false) {
            const apiErr =
              parsed.error && typeof parsed.error === 'object' && !Array.isArray(parsed.error)
                ? parsed.error
                : {};
            const code =
              typeof apiErr.code === 'string' && apiErr.code.length > 0
                ? apiErr.code
                : `E_HTTP_${status}`;
            const message =
              typeof apiErr.message === 'string' && apiErr.message.length > 0
                ? apiErr.message
                : `本地接口返回错误（HTTP ${status}）`;
            reject(new GatewayError(code, message));
            return;
          }
          reject(new GatewayError('E_BAD_RESPONSE', `本地接口返回了非预期响应（HTTP ${status}）`));
        });
      }
    );
    const limit = timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : timeoutMs;
    req.setTimeout(limit, () => {
      const timeoutErr = new Error('timeout');
      timeoutErr.code = 'ETIMEDOUT';
      req.destroy(timeoutErr);
    });
    req.on('error', (err) => reject(mapNetworkError(err, runtime)));
    if (payload) req.write(payload);
    req.end();
  });
}

async function apiRequest(method, pathWithQuery, body, timeoutMs) {
  const runtime = readRuntime();
  return httpJson(runtime, method, pathWithQuery, body, timeoutMs);
}

function buildQuery(pairs) {
  const sp = new URLSearchParams();
  for (const pair of pairs) {
    const key = pair[0];
    const value = pair[1];
    if (value !== undefined && value !== null) sp.append(key, String(value));
  }
  const query = sp.toString();
  return query.length > 0 ? `?${query}` : '';
}

// ---------- 参数校验 ----------

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function optString(args, key, required) {
  const value = args[key];
  if (value === undefined || value === null) {
    if (required) throw new ToolError('E_USAGE', `缺少必填参数 ${key}`);
    return undefined;
  }
  if (typeof value !== 'string') throw new ToolError('E_USAGE', `参数 ${key} 必须是字符串`);
  if (required && value.length === 0) throw new ToolError('E_USAGE', `参数 ${key} 不能为空`);
  if (!required && value.length === 0) throw new ToolError('E_USAGE', `参数 ${key} 不能为空字符串`);
  return value;
}

function optBoolean(args, key) {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'boolean') throw new ToolError('E_USAGE', `参数 ${key} 必须是布尔值`);
  return value;
}

function optInteger(args, key, min, max) {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new ToolError('E_USAGE', `参数 ${key} 必须是整数`);
  }
  if (value < min || value > max) {
    throw new ToolError('E_USAGE', `参数 ${key} 需在 ${min}..${max} 之间`);
  }
  return value;
}

function optStringArray(args, key) {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string' && item.length > 0)) {
    throw new ToolError('E_USAGE', `参数 ${key} 必须是非空字符串数组`);
  }
  return value.slice();
}

function pickOneId(args, keys) {
  const picked = [];
  for (const key of keys) {
    const value = args[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string' || value.length === 0) {
      throw new ToolError('E_USAGE', `参数 ${key} 必须是非空字符串`);
    }
    picked.push({ key, value });
  }
  if (picked.length === 0) {
    throw new ToolError('E_USAGE', `必须提供 ${keys.join(' / ')} 之一`);
  }
  if (picked.length > 1) {
    throw new ToolError('E_USAGE', `${keys.join(' / ')} 只能提供一个`);
  }
  return picked[0];
}

// ---------- 工具定义 ----------

const TOOLS = [
  {
    name: 'yangge_status',
    description:
      '查看阳鸽本地接口状态：版本、本机节点 ID（nodeId）、昵称、事件游标（eventCursor）。发送或监听前可先调用确认网关可用。',
    inputSchema: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'yangge_list_contacts',
    description:
      '查看或搜索联系人。返回 [{nodeId,name,online,company,dept,team}]；发私聊前用 nodeId 确认接收人。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '按姓名 / 组织等关键字搜索（可选）' },
        onlineOnly: { type: 'boolean', description: '仅返回在线联系人（可选）' }
      }
    }
  },
  {
    name: 'yangge_list_groups',
    description: '查看讨论组 / 群聊列表。返回 [{groupId,name,ownerId,members:[{nodeId,name}]}]。',
    inputSchema: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'yangge_list_conversations',
    description:
      '查看会话列表（含 id、类型、对端/群 ID、未读数、置顶、免打扰、@ 提及、预览等）。',
    inputSchema: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'yangge_get_messages',
    description:
      '查看某个会话的历史消息（按时间升序）。convId / peerId / groupId 三选一必填；limit 1..200 默认 50，beforeSeq 用于翻页。',
    inputSchema: {
      type: 'object',
      properties: {
        convId: { type: 'string', description: '会话 ID（与 peerId/groupId 三选一）' },
        peerId: { type: 'string', description: '私聊对方节点 ID（与 convId/groupId 三选一）' },
        groupId: { type: 'string', description: '群聊 groupId（与 convId/peerId 三选一）' },
        limit: { type: 'integer', minimum: 1, maximum: 200, description: '返回条数 1..200，默认 50' },
        beforeSeq: { type: 'integer', minimum: 0, description: '只返回 seq 小于该值的消息（翻页）' }
      },
      anyOf: [{ required: ['convId'] }, { required: ['peerId'] }, { required: ['groupId'] }]
    }
  },
  {
    name: 'yangge_send_message',
    description:
      '以本机用户身份发送消息。peerId 与 groupId 二选一；群聊 groupId 可传 mentions（成员 nodeId 或 "@all"）和 replyTo；单聊 peerId 不支持 mentions/replyTo（传入会返回 E_USAGE）；text 必填。',
    inputSchema: {
      type: 'object',
      properties: {
        peerId: { type: 'string', description: '私聊对方节点 ID（与 groupId 二选一；不支持 mentions/replyTo）' },
        groupId: { type: 'string', description: '群聊 groupId（与 peerId 二选一）' },
        text: { type: 'string', description: '消息正文' },
        mentions: {
          type: 'array',
          items: { type: 'string' },
          description: '仅群聊可用：被 @ 的成员 nodeId 列表；@所有人 用 "@all"'
        },
        replyTo: { type: 'string', description: '仅群聊可用：引用回复的源消息 ID（可选）' }
      },
      required: ['text'],
      anyOf: [{ required: ['peerId'] }, { required: ['groupId'] }]
    }
  },
  {
    name: 'yangge_send_image',
    description:
      '以本机用户身份发送本地图片消息。peerId 与 groupId 二选一；path 必填，为本机图片绝对路径（png/jpg/jpeg/gif/webp/bmp）。图片格式与大小由阳鸽校验；发送前先确认目标 nodeId/groupId 无误。',
    inputSchema: {
      type: 'object',
      properties: {
        peerId: { type: 'string', description: '私聊对方节点 ID（与 groupId 二选一）' },
        groupId: { type: 'string', description: '群聊 groupId（与 peerId 二选一）' },
        path: {
          type: 'string',
          description: '本机图片绝对路径，例如 C:\\Users\\me\\Pictures\\a.png 或 /home/me/a.png'
        }
      },
      required: ['path'],
      anyOf: [{ required: ['peerId'] }, { required: ['groupId'] }]
    }
  },
  {
    name: 'yangge_wait_events',
    description:
      '等待新消息 / 消息状态事件（长轮询）。since 缺省时先取当前 eventCursor；timeoutSeconds 0..60（默认 25）。返回 {cursor,events,resync?}。',
    inputSchema: {
      type: 'object',
      properties: {
        since: { type: 'integer', minimum: 0, description: '上次返回的 eventCursor（可选）' },
        timeoutSeconds: {
          type: 'integer',
          minimum: 0,
          maximum: 60,
          description: '等待秒数 0..60，默认 25'
        }
      }
    }
  }
];

// ---------- 工具执行 ----------

async function runTool(name, rawArgs) {
  const args = rawArgs === undefined || rawArgs === null ? {} : rawArgs;
  if (!isPlainObject(args)) throw new ToolError('E_USAGE', 'arguments 必须是对象');

  switch (name) {
    case 'yangge_status': {
      return apiRequest('GET', '/v1/status');
    }
    case 'yangge_list_contacts': {
      const query = optString(args, 'query', false);
      const onlineOnly = optBoolean(args, 'onlineOnly');
      return apiRequest(
        'GET',
        '/v1/contacts' + buildQuery([['query', query], ['online', onlineOnly ? '1' : undefined]])
      );
    }
    case 'yangge_list_groups': {
      return apiRequest('GET', '/v1/groups');
    }
    case 'yangge_list_conversations': {
      return apiRequest('GET', '/v1/conversations');
    }
    case 'yangge_get_messages': {
      const target = pickOneId(args, ['convId', 'peerId', 'groupId']);
      const limit = optInteger(args, 'limit', 1, 200);
      const beforeSeq = optInteger(args, 'beforeSeq', 0, Number.MAX_SAFE_INTEGER);
      const params = [[target.key, target.value]];
      if (limit !== undefined) params.push(['limit', limit]);
      if (beforeSeq !== undefined) params.push(['beforeSeq', beforeSeq]);
      return apiRequest('GET', '/v1/messages' + buildQuery(params));
    }
    case 'yangge_send_message': {
      const target = pickOneId(args, ['peerId', 'groupId']);
      const text = optString(args, 'text', true);
      const mentions = optStringArray(args, 'mentions');
      const replyTo = optString(args, 'replyTo', false);
      if (target.key === 'peerId' && (mentions !== undefined || replyTo !== undefined)) {
        throw new ToolError('E_USAGE', '单聊 peerId 不支持 mentions / replyTo，这些参数仅用于群聊 groupId');
      }
      const body = {
        to: {
          type: target.key === 'peerId' ? 'peer' : 'group',
          id: target.value
        },
        text
      };
      if (mentions !== undefined && mentions.length > 0) body.mentions = mentions;
      if (replyTo !== undefined) body.replyTo = replyTo;
      return apiRequest('POST', '/v1/messages', body);
    }
    case 'yangge_send_image': {
      const target = pickOneId(args, ['peerId', 'groupId']);
      const imagePath = optString(args, 'path', true);
      return apiRequest('POST', '/v1/images', {
        to: {
          type: target.key === 'peerId' ? 'peer' : 'group',
          id: target.value
        },
        path: imagePath
      });
    }
    case 'yangge_wait_events': {
      const sinceOpt = optInteger(args, 'since', 0, Number.MAX_SAFE_INTEGER);
      const timeoutOpt = optInteger(args, 'timeoutSeconds', 0, 60);
      const timeout = timeoutOpt === undefined ? DEFAULT_EVENTS_TIMEOUT : timeoutOpt;
      let since = sinceOpt;
      if (since === undefined) {
        const status = await apiRequest('GET', '/v1/status');
        const cursor = status && typeof status === 'object' ? status.eventCursor : undefined;
        since = typeof cursor === 'number' && Number.isFinite(cursor) && cursor >= 0 ? cursor : 0;
      }
      return apiRequest(
        'GET',
        '/v1/events' + buildQuery([['since', since], ['timeout', timeout]]),
        undefined,
        (timeout + 5) * 1000
      );
    }
    default:
      throw new ToolError('E_USAGE', `未知工具：${name}`);
  }
}

function toolFailure(code, message) {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify({ ok: false, error: { code, message } })
      }
    ],
    isError: true
  };
}

async function callTool(name, rawArgs) {
  try {
    const data = await runTool(name, rawArgs);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(data === undefined ? null : data)
        }
      ]
    };
  } catch (err) {
    const code = err && typeof err.code === 'string' && err.code.length > 0 ? err.code : 'E_TOOL';
    const message = err && err.message ? err.message : String(err);
    return toolFailure(code, message);
  }
}

// ---------- JSON-RPC ----------

function writeMessage(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function rpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function hasId(message) {
  return isPlainObject(message) && Object.prototype.hasOwnProperty.call(message, 'id');
}

async function handleMessage(message) {
  if (!isPlainObject(message) || typeof message.method !== 'string') {
    return rpcError(hasId(message) ? message.id : null, -32600, 'Invalid Request');
  }
  const method = message.method;
  const params = isPlainObject(message.params) ? message.params : {};
  const isNotification = !hasId(message);

  if (isNotification) {
    // notifications/initialized 及其他 notifications/* 均忽略，不回复
    return null;
  }
  const id = message.id === undefined ? null : message.id;

  if (method === 'initialize') {
    return rpcResult(id, {
      protocolVersion: DEFAULT_PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: { name: SERVER_NAME, version: SERVER_VERSION }
    });
  }
  if (method === 'notifications/initialized') {
    // 不带 id 的通知在上方已忽略；误带 id 时按请求返回空结果避免客户端等待
    return rpcResult(id, {});
  }
  if (method === 'ping') {
    return rpcResult(id, {});
  }
  if (method === 'tools/list') {
    return rpcResult(id, { tools: TOOLS });
  }
  if (method === 'tools/call') {
    const name = params.name;
    if (typeof name !== 'string' || name.length === 0) {
      return rpcError(id, -32602, 'Invalid params: missing tool name');
    }
    const known = TOOLS.some((tool) => tool.name === name);
    if (!known) {
      return rpcError(id, -32602, `Invalid params: unknown tool ${name}`);
    }
    const result = await callTool(name, params.arguments);
    return rpcResult(id, result);
  }
  return rpcError(id, -32601, 'Method not found');
}

function handleLine(line) {
  const text = line.trim();
  if (text.length === 0) return;
  let message;
  try {
    message = JSON.parse(text);
  } catch (err) {
    writeMessage(rpcError(null, -32700, 'Parse error'));
    return;
  }
  handleMessage(message).then(
    (response) => {
      if (response) writeMessage(response);
    },
    (err) => {
      const messageText = err && err.message ? err.message : String(err);
      process.stderr.write(`[yangge-mcp] internal error: ${messageText}\n`);
      if (hasId(message)) {
        writeMessage(rpcError(message.id, -32603, 'Internal error'));
      }
    }
  );
}

function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    process.stderr.write(
      '阳鸽 MCP stdio server（零依赖，Node >= 16）。由 MCP 客户端以子进程方式启动，通过 stdin/stdout 交换 JSON-RPC 2.0。\n'
    );
    return;
  }
  process.stdout.on('error', (err) => {
    if (err && err.code === 'EPIPE') process.exit(0);
  });
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
    terminal: false
  });
  rl.on('line', (line) => handleLine(line));
  rl.on('close', () => {
    // 客户端关闭 stdin：立即退出并中止在途请求，避免长轮询（如 yangge_wait_events）滞留进程
    process.exit(0);
  });
}

main();
