#!/usr/bin/env node
'use strict';

// 阳鸽本地接口 CLI（Node 16+，零依赖，仅使用 node: 内置模块）
// 运行时文件 local-api.json：{ version:1, port, token, pid }

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { URLSearchParams } from 'node:url';

const APP_NAME = '阳鸽';
const API_HOST = '127.0.0.1';
const DEFAULT_TIMEOUT_MS = 10000;
const FOLLOW_DEFAULT_POLL_TIMEOUT = 25;
const FOLLOW_MIN_IDLE_MS = 1000;
const FOLLOW_RETRY_MIN_MS = 1000;
const FOLLOW_RETRY_MAX_MS = 5000;

const USAGE = `阳鸽（YangGe）本地接口 CLI

用法：
  yangge <command> [options]

命令：
  status
      查看本地接口状态 { version, nodeId, nick, eventCursor }
  contacts [--query <text>] [--online]
      查看联系人或按关键字搜索；--online 仅返回在线联系人
  groups
      查看讨论组 / 群聊列表
  conversations
      查看会话列表（未读、置顶、@ 提及等）
  messages (--conv <convId> | --peer <nodeId> | --group <groupId>)
           [--limit N] [--before-seq N]
      查看会话消息（升序；limit 1..200，默认 50）
  send (--peer <nodeId> | --group <groupId>) (--text <text> | --stdin)
       [--mention <nodeId>]... [--mention-all] [--reply-to <msgId>]
      发送消息；--mention-all 等价于 @所有人（@all）；--stdin 从标准输入读取正文；
      --mention / --mention-all / --reply-to 仅群聊（--group）可用
  send-image (--peer <nodeId> | --group <groupId>) --path <file>
      发送本地图片消息（--path 为本机图片绝对路径；图片格式与大小由阳鸽校验）
  events [--since N] [--timeout N] [--follow]
      拉取或监听事件；单次默认 timeout=0，--follow 默认 timeout=25 且每轮输出一行 JSON；
      --since 缺省时先调用 /v1/status 取 eventCursor 作为起点；--follow 遇连接错误
      自动重连（每次重读运行时文件，退避 1s→2s→最多 5s，提示写 stderr），
      空轮询（如 --timeout 0）至少间隔 1 秒
  help | --help | -h
      显示本帮助

通用选项：
  --pretty    格式化输出 JSON（默认单行；--follow 建议保持单行）

运行时文件（local-api.json）查找顺序：
  1. 环境变量 YANGGE_LOCAL_API_FILE 指定的路径
  2. 环境变量 PANTRY_USER_DATA 目录下的 local-api.json
  3. 默认 userData 目录：
     Windows  %APPDATA%/阳鸽/local-api.json
     macOS    ~/Library/Application Support/阳鸽/local-api.json
     Linux    \${XDG_CONFIG_HOME:-~/.config}/阳鸽/local-api.json

输出与退出码：
  成功：stdout 输出 data 的 JSON（默认单行）
  失败：stderr 输出 {"ok":false,"error":{"code","message"}}
  退出码：0 成功；1 参数 / 接口 / 逻辑错误；2 未找到运行时文件或无法连接阳鸽`;

class CliError extends Error {
  constructor(code, message, exitCode) {
    super(message);
    this.name = 'CliError';
    this.code = code;
    this.exitCode = exitCode === undefined ? 1 : exitCode;
  }
}

function usageError(message) {
  const err = new CliError('E_USAGE', message, 1);
  err.isUsage = true;
  return err;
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
      throw new CliError(
        'E_RUNTIME_NOT_FOUND',
        `未找到阳鸽本地接口运行时文件：${file}。请确认阳鸽正在运行，并已在 设置 → 通用 → 本地 MCP / Agent 接口 中开启。`,
        2
      );
    }
    throw new CliError(
      'E_RUNTIME_READ',
      `读取运行时文件失败：${file}（${(err && err.code) || 'unknown'}）。请确认当前用户有权限访问该文件。`,
      2
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new CliError(
      'E_RUNTIME_INVALID',
      `运行时文件不是合法 JSON：${file}。请重启阳鸽以重新写入该文件。`,
      2
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new CliError('E_RUNTIME_INVALID', `运行时文件内容格式无效：${file}。请重启阳鸽以重新写入该文件。`, 2);
  }
  const port = parsed.port;
  const token = parsed.token;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new CliError('E_RUNTIME_INVALID', `运行时文件中的 port 无效：${file}。请重启阳鸽以重新写入该文件。`, 2);
  }
  if (typeof token !== 'string' || token.length === 0) {
    throw new CliError('E_RUNTIME_INVALID', `运行时文件中的 token 无效：${file}。请重启阳鸽以重新写入该文件。`, 2);
  }
  return { file, port, token };
}

function networkError(err, runtime) {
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
    return new CliError(
      'E_GATEWAY_UNREACHABLE',
      `无法连接阳鸽本地接口（${API_HOST}:${runtime.port}，${code || msg}）。请确认阳鸽正在运行且已开启 设置 → 通用 → 本地 MCP / Agent 接口。`,
      2
    );
  }
  return new CliError(
    'E_GATEWAY_UNREACHABLE',
    `连接阳鸽本地接口失败（${code || msg}）。请确认阳鸽正在运行且本地接口已开启。`,
    2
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
          reject(networkError(abortedErr, runtime));
        });
        res.on('error', (err) => reject(networkError(err, runtime)));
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
          if (status < 200 || status >= 300) {
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.ok === false) {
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
              reject(new CliError(code, message, 1));
              return;
            }
            if (status === 401 || status === 403) {
              reject(
                new CliError(
                  'E_AUTH',
                  `本地接口鉴权失败（HTTP ${status}）。请确认运行时文件中的 token 有效，必要时重启阳鸽。`,
                  1
                )
              );
              return;
            }
            if (status === 404) {
              reject(
                new CliError('E_NOT_FOUND', `本地接口路径不存在（HTTP 404）：${method} ${pathWithQuery}`, 1)
              );
              return;
            }
            if (status === 400) {
              reject(new CliError('E_BAD_REQUEST', '本地接口拒绝了请求（HTTP 400）', 1));
              return;
            }
            if (status >= 500) {
              reject(new CliError('E_GATEWAY', `阳鸽本地接口内部错误（HTTP ${status}）`, 1));
              return;
            }
            reject(new CliError(`E_HTTP_${status}`, `本地接口返回错误（HTTP ${status}）`, 1));
            return;
          }
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.ok === true) {
            resolve(parsed.data);
            return;
          }
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.ok === false) {
            const apiErr =
              parsed.error && typeof parsed.error === 'object' && !Array.isArray(parsed.error)
                ? parsed.error
                : {};
            const code =
              typeof apiErr.code === 'string' && apiErr.code.length > 0 ? apiErr.code : `E_HTTP_${status}`;
            const message =
              typeof apiErr.message === 'string' && apiErr.message.length > 0
                ? apiErr.message
                : `本地接口返回错误（HTTP ${status}）`;
            reject(new CliError(code, message, 1));
            return;
          }
          reject(new CliError('E_BAD_RESPONSE', `本地接口返回了非预期响应（HTTP ${status}）`, 1));
        });
      }
    );
    const limit = timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : timeoutMs;
    req.setTimeout(limit, () => {
      const timeoutErr = new Error('timeout');
      timeoutErr.code = 'ETIMEDOUT';
      req.destroy(timeoutErr);
    });
    req.on('error', (err) => reject(networkError(err, runtime)));
    if (payload) req.write(payload);
    req.end();
  });
}

async function apiRequest(method, pathWithQuery, body, timeoutMs) {
  const runtime = readRuntime();
  return httpJson(runtime, method, pathWithQuery, body, timeoutMs);
}

function toQuery(pairs) {
  const sp = new URLSearchParams();
  for (const pair of pairs) {
    const key = pair[0];
    const value = pair[1];
    if (value !== undefined && value !== null) sp.append(key, String(value));
  }
  const query = sp.toString();
  return query.length > 0 ? `?${query}` : '';
}

function parseOptions(argv, spec) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (typeof token !== 'string' || !token.startsWith('--')) {
      throw usageError(`无法识别的参数：${token}`);
    }
    let name = token.slice(2);
    let inline;
    const eq = name.indexOf('=');
    if (eq >= 0) {
      inline = name.slice(eq + 1);
      name = name.slice(0, eq);
    }
    if (name === 'pretty') {
      if (inline !== undefined) throw usageError('选项 --pretty 不接受参数值');
      out.pretty = true;
      continue;
    }
    const def = spec[name];
    if (!def) throw usageError(`未知选项：--${name}`);
    if (def.type === 'bool') {
      if (inline !== undefined) throw usageError(`选项 --${name} 不接受参数值`);
      out[def.key] = true;
      continue;
    }
    let value = inline;
    if (value === undefined) {
      if (i + 1 >= argv.length) throw usageError(`选项 --${name} 缺少参数值`);
      value = argv[++i];
    }
    if (def.type === 'multi') {
      if (!Array.isArray(out[def.key])) out[def.key] = [];
      out[def.key].push(value);
    } else {
      if (out[def.key] !== undefined) throw usageError(`选项 --${name} 重复出现`);
      out[def.key] = value;
    }
  }
  return out;
}

function parseNonNegativeInt(raw, label) {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw.trim())) {
    throw usageError(`${label} 需为不小于 0 的整数`);
  }
  const value = Number(raw.trim());
  if (!Number.isSafeInteger(value)) {
    throw usageError(`${label} 数值过大`);
  }
  return value;
}

function parseIntInRange(raw, label, min, max) {
  if (typeof raw !== 'string' || !/^-?\d+$/.test(raw.trim())) {
    throw usageError(`${label} 需为整数`);
  }
  const value = Number(raw.trim());
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw usageError(`${label} 需在 ${min}..${max} 之间`);
  }
  return value;
}

function requireNonEmpty(value, flag) {
  if (typeof value !== 'string' || value.length === 0) {
    throw usageError(`选项 ${flag} 需要非空值`);
  }
  return value;
}

function pickOne(opts, entries) {
  const picked = [];
  for (const entry of entries) {
    if (opts[entry.key] !== undefined) {
      picked.push({ key: entry.key, value: requireNonEmpty(opts[entry.key], entry.flag) });
    }
  }
  if (picked.length === 0) {
    throw usageError(`必须提供 ${entries.map((e) => e.flag).join(' 或 ')} 之一`);
  }
  if (picked.length > 1) {
    throw usageError(`${entries.map((e) => e.flag).join(' 与 ')} 不能同时使用`);
  }
  return picked[0];
}

function printJson(data, pretty) {
  const value = data === undefined ? null : data;
  const text = pretty ? JSON.stringify(value, null, 2) : JSON.stringify(value);
  process.stdout.write(`${text}\n`);
}

function readStdinText() {
  let raw;
  try {
    raw = fs.readFileSync(0, 'utf8');
  } catch (err) {
    throw new CliError('E_STDIN', `读取标准输入失败（${(err && err.code) || 'unknown'}）`, 1);
  }
  return raw.trim();
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function commandStatus(rest) {
  const opts = parseOptions(rest, {});
  const data = await apiRequest('GET', '/v1/status');
  printJson(data, opts.pretty);
}

async function commandContacts(rest) {
  const opts = parseOptions(rest, {
    query: { key: 'query', type: 'string' },
    online: { key: 'online', type: 'bool' }
  });
  const pathWithQuery =
    '/v1/contacts' +
    toQuery([
      ['query', opts.query],
      ['online', opts.online ? '1' : undefined]
    ]);
  const data = await apiRequest('GET', pathWithQuery);
  printJson(data, opts.pretty);
}

async function commandGroups(rest) {
  const opts = parseOptions(rest, {});
  const data = await apiRequest('GET', '/v1/groups');
  printJson(data, opts.pretty);
}

async function commandConversations(rest) {
  const opts = parseOptions(rest, {});
  const data = await apiRequest('GET', '/v1/conversations');
  printJson(data, opts.pretty);
}

async function commandMessages(rest) {
  const opts = parseOptions(rest, {
    conv: { key: 'conv', type: 'string' },
    peer: { key: 'peer', type: 'string' },
    group: { key: 'group', type: 'string' },
    limit: { key: 'limit', type: 'string' },
    'before-seq': { key: 'beforeSeq', type: 'string' }
  });
  const target = pickOne(opts, [
    { key: 'conv', flag: '--conv' },
    { key: 'peer', flag: '--peer' },
    { key: 'group', flag: '--group' }
  ]);
  const limit =
    opts.limit === undefined ? undefined : parseIntInRange(opts.limit, '--limit', 1, 200);
  const beforeSeq =
    opts.beforeSeq === undefined ? undefined : parseNonNegativeInt(opts.beforeSeq, '--before-seq');
  const params = [];
  if (target.key === 'conv') params.push(['convId', target.value]);
  else if (target.key === 'peer') params.push(['peerId', target.value]);
  else params.push(['groupId', target.value]);
  if (limit !== undefined) params.push(['limit', limit]);
  if (beforeSeq !== undefined) params.push(['beforeSeq', beforeSeq]);
  const data = await apiRequest('GET', '/v1/messages' + toQuery(params));
  printJson(data, opts.pretty);
}

async function commandSend(rest) {
  const opts = parseOptions(rest, {
    peer: { key: 'peer', type: 'string' },
    group: { key: 'group', type: 'string' },
    text: { key: 'text', type: 'string' },
    stdin: { key: 'stdin', type: 'bool' },
    mention: { key: 'mention', type: 'multi' },
    'mention-all': { key: 'mentionAll', type: 'bool' },
    'reply-to': { key: 'replyTo', type: 'string' }
  });
  const target = pickOne(opts, [
    { key: 'peer', flag: '--peer' },
    { key: 'group', flag: '--group' }
  ]);
  if (opts.text !== undefined && opts.stdin) {
    throw usageError('--text 与 --stdin 不能同时使用');
  }
  if (opts.text === undefined && !opts.stdin) {
    throw usageError('必须提供 --text <text> 或 --stdin 之一');
  }
  let text = opts.stdin ? readStdinText() : opts.text;
  if (typeof text !== 'string' || text.length === 0) {
    throw usageError('消息内容不能为空');
  }
  const mentions = [];
  if (Array.isArray(opts.mention)) {
    for (const id of opts.mention) {
      requireNonEmpty(id, '--mention');
      mentions.push(id);
    }
  }
  if (opts.mentionAll) mentions.unshift('@all');
  const uniqueMentions = [];
  for (const id of mentions) {
    if (!uniqueMentions.includes(id)) uniqueMentions.push(id);
  }
  let replyTo;
  if (opts.replyTo !== undefined) {
    replyTo = requireNonEmpty(opts.replyTo, '--reply-to');
  }
  if (target.key === 'peer' && (uniqueMentions.length > 0 || replyTo !== undefined)) {
    throw usageError('单聊（--peer）不支持 --mention / --mention-all / --reply-to，这些选项仅用于群聊（--group）');
  }
  const body = {
    to: {
      type: target.key === 'peer' ? 'peer' : 'group',
      id: target.value
    },
    text
  };
  if (uniqueMentions.length > 0) body.mentions = uniqueMentions;
  if (replyTo !== undefined) body.replyTo = replyTo;
  const data = await apiRequest('POST', '/v1/messages', body);
  printJson(data, opts.pretty);
}

async function commandSendImage(rest) {
  const opts = parseOptions(rest, {
    peer: { key: 'peer', type: 'string' },
    group: { key: 'group', type: 'string' },
    path: { key: 'path', type: 'string' }
  });
  const target = pickOne(opts, [
    { key: 'peer', flag: '--peer' },
    { key: 'group', flag: '--group' }
  ]);
  const imagePath = requireNonEmpty(opts.path, '--path');
  const body = {
    to: {
      type: target.key === 'peer' ? 'peer' : 'group',
      id: target.value
    },
    path: imagePath
  };
  const data = await apiRequest('POST', '/v1/images', body);
  printJson(data, opts.pretty);
}

async function getEventStartCursor() {
  const status = await apiRequest('GET', '/v1/status');
  const cursor = status && typeof status === 'object' ? status.eventCursor : undefined;
  return typeof cursor === 'number' && Number.isFinite(cursor) && cursor >= 0 ? cursor : 0;
}

async function commandEvents(rest) {
  const opts = parseOptions(rest, {
    since: { key: 'since', type: 'string' },
    timeout: { key: 'timeout', type: 'string' },
    follow: { key: 'follow', type: 'bool' }
  });
  const sinceOpt =
    opts.since === undefined ? undefined : parseNonNegativeInt(opts.since, '--since');
  const timeoutOpt =
    opts.timeout === undefined ? undefined : parseIntInRange(opts.timeout, '--timeout', 0, 60);

  if (!opts.follow) {
    const since = sinceOpt === undefined ? await getEventStartCursor() : sinceOpt;
    const timeout = timeoutOpt === undefined ? 0 : timeoutOpt;
    const data = await apiRequest(
      'GET',
      '/v1/events' + toQuery([['since', since], ['timeout', timeout]]),
      undefined,
      (timeout + 5) * 1000
    );
    printJson(data, opts.pretty);
    return;
  }

  let since = sinceOpt;
  const timeout = timeoutOpt === undefined ? FOLLOW_DEFAULT_POLL_TIMEOUT : timeoutOpt;
  const requestTimeoutMs = (timeout + 5) * 1000;
  let retryDelayMs = FOLLOW_RETRY_MIN_MS;
  for (;;) {
    try {
      // 每轮都经 apiRequest 重新读取运行时文件，阳鸽重启换端口/ token 后可自动接续
      if (since === undefined) since = await getEventStartCursor();
      const startedAt = Date.now();
      const data = await apiRequest(
        'GET',
        '/v1/events' + toQuery([['since', since], ['timeout', timeout]]),
        undefined,
        requestTimeoutMs
      );
      retryDelayMs = FOLLOW_RETRY_MIN_MS;
      printJson(data, opts.pretty);
      if (data && typeof data === 'object' && typeof data.cursor === 'number' && Number.isFinite(data.cursor)) {
        since = data.cursor;
      }
      const elapsed = Date.now() - startedAt;
      const empty = !data || !Array.isArray(data.events) || data.events.length === 0;
      if (empty && elapsed < FOLLOW_MIN_IDLE_MS) {
        await delay(FOLLOW_MIN_IDLE_MS - elapsed);
      }
    } catch (err) {
      const code = (err && err.code) || 'E_NETWORK';
      const message = (err && err.message) || String(err);
      process.stderr.write(
        `[yangge] events 连接中断（${code}: ${message}），${retryDelayMs / 1000}s 后重连...\n`
      );
      await delay(retryDelayMs);
      retryDelayMs = Math.min(retryDelayMs * 2, FOLLOW_RETRY_MAX_MS);
    }
  }
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0) {
    throw usageError('缺少命令');
  }
  const command = argv[0];
  const rest = argv.slice(1);
  if (command === 'help' || command === '--help' || command === '-h') {
    process.stdout.write(`${USAGE}\n`);
    return;
  }
  if (command === 'status') return commandStatus(rest);
  if (command === 'contacts') return commandContacts(rest);
  if (command === 'groups') return commandGroups(rest);
  if (command === 'conversations') return commandConversations(rest);
  if (command === 'messages') return commandMessages(rest);
  if (command === 'send') return commandSend(rest);
  if (command === 'send-image') return commandSendImage(rest);
  if (command === 'events') return commandEvents(rest);
  throw usageError(`未知命令：${command}`);
}

process.stdout.on('error', (err) => {
  if (err && err.code === 'EPIPE') process.exit(0);
});

main().then(
  () => {
    // 正常结束
  },
  (err) => {
    const isUsage = Boolean(err && err.isUsage);
    const code = (err && err.code) || (isUsage ? 'E_USAGE' : 'E_INTERNAL');
    const message = (err && err.message) || String(err);
    const exitCode = isUsage ? 1 : err && typeof err.exitCode === 'number' ? err.exitCode : 1;
    process.stderr.write(`${JSON.stringify({ ok: false, error: { code, message } })}\n`);
    if (isUsage) process.stderr.write(`${USAGE}\n`);
    process.exitCode = exitCode;
  }
);
