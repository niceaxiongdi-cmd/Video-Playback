import { HttpException, Injectable, OnModuleDestroy } from '@nestjs/common';
import type { MessageEvent } from '@platform/shared';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { AuthCodeService } from './auth-code.service.js';
import { AuthService } from './auth.service.js';
import { MessagesService } from './messages.service.js';

interface Socket {
  once(event: 'close' | 'error', listener: () => void): void;
  on(event: 'message', listener: (value: Buffer, binary: boolean) => void): void;
  readyState: number;
  bufferedAmount: number;
  send(data: string): void;
  close(code: number): void;
  terminate(): void;
}

interface WebSocketServer {
  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer, ready: (connection: Socket) => void): void;
  close(): void;
}

function loadWebSocketServer(): new (options: { noServer: true; maxPayload: number; perMessageDeflate: false }) => WebSocketServer {
  try {
    return require('ws').WebSocketServer;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'MODULE_NOT_FOUND') throw error;
    // Existing workspace installations can use the copy of ws shipped by Next.js.
    return require('next/dist/compiled/ws').WebSocketServer;
  }
}

function sameOrigin(request: IncomingMessage) {
  try {
    const origin = new URL(request.headers.origin ?? '');
    const forwardedHost = request.headers['x-forwarded-host'];
    const host = typeof forwardedHost === 'string' ? forwardedHost.split(',')[0].trim() : request.headers.host;
    return ['http:', 'https:'].includes(origin.protocol) && origin.host === host;
  } catch { return false; }
}

@Injectable()
export class MessageSocket implements OnModuleDestroy {
  private readonly server = new (loadWebSocketServer())({ noServer: true, maxPayload: 16 * 1024, perMessageDeflate: false });
  private readonly clients = new Map<Socket, { userId: string; request: IncomingMessage }>();
  private heartbeat?: ReturnType<typeof setInterval>;

  constructor(private readonly auth: AuthService, private readonly codes: AuthCodeService, private readonly messages: MessagesService) {}

  attach(server: Server) {
    server.on('upgrade', (request, socket, head) => {
      const reject = (status: string) => { if (!socket.destroyed) socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`); };
      socket.once('error', () => socket.destroy());
      if (request.url !== '/api/messages/socket') return reject('404 Not Found');
      if (!sameOrigin(request)) return reject('403 Forbidden');
      void this.auth.current(request).then((viewer) => {
        if (!viewer) return reject('401 Unauthorized');
        if (!socket.destroyed) this.server.handleUpgrade(request, socket, head, (connection) => this.connected(connection, viewer.id, request));
      }).catch(() => reject('503 Service Unavailable'));
    });
    this.heartbeat = setInterval(() => {
      for (const client of this.clients.keys()) void this.authorized(client);
    }, 45_000);
    this.heartbeat.unref();
  }

  private connected(connection: Socket, userId: string, request: IncomingMessage) {
    this.clients.set(connection, { userId, request });
    connection.once('close', () => this.clients.delete(connection));
    connection.once('error', () => connection.terminate());
    let sending = false;
    connection.on('message', (data, binary) => {
      if (binary) { connection.close(1003); return; }
      if (sending) { connection.close(1008); return; }
      sending = true;
      void this.receive(connection, data).finally(() => { sending = false; });
    });
  }

  private async authorized(connection: Socket) {
    const client = this.clients.get(connection);
    if (!client || connection.readyState !== 1) return undefined;
    try {
      const viewer = await this.auth.current(client.request);
      if (viewer?.id === client.userId) return viewer;
    } catch { connection.close(1011); return undefined; }
    connection.close(4401);
    return undefined;
  }

  private reply(connection: Socket, event: MessageEvent) {
    if (connection.readyState !== 1) return;
    if (connection.bufferedAmount > 256 * 1024) { connection.terminate(); return; }
    connection.send(JSON.stringify(event));
  }

  notifyReviewNotices(userId: string, videoChanged: boolean) {
    this.notifyUser(userId, { type: 'review-notices', videoChanged });
  }

  notifyDirectMessagesRead(userId: string) {
    this.notifyUser(userId, { type: 'direct-messages-read' });
  }

  private notifyUser(userId: string, event: MessageEvent) {
    for (const [connection, client] of this.clients) {
      if (client.userId !== userId) continue;
      void this.authorized(connection).then((account) => {
        if (account) this.reply(connection, event);
      });
    }
  }

  private async receive(connection: Socket, data: Buffer) {
    let requestId: string | undefined;
    try {
      const viewer = await this.authorized(connection);
      if (!viewer) return;
      const payload = JSON.parse(data.toString()) as { type?: unknown; uid?: unknown; body?: unknown; requestId?: unknown } | null;
      if (typeof payload?.requestId === 'string' && /^[a-z0-9-]{1,64}$/i.test(payload.requestId)) requestId = payload.requestId;
      if (payload?.type !== 'send' || !requestId) return this.reply(connection, { type: 'error', message: '消息格式无效。', requestId });
      await this.codes.limit('direct-message', viewer.id, 60);
      const sent = await this.messages.send(viewer.id, payload.uid, payload.body);
      this.reply(connection, { type: 'message', message: sent.message, requestId });
      for (const [peer, client] of this.clients) {
        if (peer !== connection && (client.userId === sent.recipientId || client.userId === viewer.id)) {
          void this.authorized(peer).then((account) => { if (account) this.reply(peer, { type: 'message', message: sent.message }); });
        }
      }
    } catch (error) {
      this.reply(connection, { type: 'error', message: error instanceof HttpException ? error.message : '消息发送失败，请稍后重试。', requestId });
    }
  }

  onModuleDestroy() {
    clearInterval(this.heartbeat);
    for (const connection of this.clients.keys()) connection.terminate();
    this.server.close();
  }
}
