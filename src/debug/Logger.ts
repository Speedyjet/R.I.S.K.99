/**
 * Журнал игры для анализа.
 * — В dev (npm run dev) пачки событий раз в 2 с уходят на POST /__log → logs/session-*.jsonl.
 * — Последние события дублируются в памяти (window.__log.tail()) на случай сборки без dev-сервера.
 * — Перехватывает console.info/warn/error и необработанные ошибки, чтобы существующие
 *   сообщения [Career]/[Race]/[Damage] попадали в журнал без дублирования кода.
 */
export type LogKind = 'console' | 'error' | 'event' | 'telemetry' | 'career';

export interface LogEntry {
  /** мс от начала сессии */
  t: number;
  /** время ISO — для склейки с тем, что пишет пользователь */
  at: string;
  kind: LogKind;
  type: string;
  data?: unknown;
}

const FLUSH_MS = 2000;
const TAIL_SIZE = 3000;

class GameLogger {
  readonly session = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  private readonly start = performance.now();
  private queue: LogEntry[] = [];
  private readonly tailBuf: LogEntry[] = [];
  private installed = false;
  private readonly remote = import.meta.env.DEV;

  install(): void {
    if (this.installed) return;
    this.installed = true;
    for (const level of ['info', 'warn', 'error'] as const) {
      const orig = console[level].bind(console);
      console[level] = (...args: unknown[]) => {
        orig(...args);
        this.push('console', level, args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : typeof a === 'string' ? a : safeJson(a))).join(' '));
      };
    }
    window.addEventListener('error', (e) => this.push('error', 'window.error', { message: e.message, file: e.filename, line: e.lineno, stack: e.error?.stack }));
    window.addEventListener('unhandledrejection', (e) => this.push('error', 'unhandledrejection', { reason: String(e.reason), stack: (e.reason as Error | undefined)?.stack }));
    window.addEventListener('pagehide', () => this.flush(true));
    setInterval(() => this.flush(false), FLUSH_MS);
    this.push('event', 'session.start', { userAgent: navigator.userAgent, screen: `${screen.width}x${screen.height}@${devicePixelRatio}` });
  }

  /** Событие игры (структурные данные). */
  event(type: string, data?: unknown): void {
    this.push('event', type, data);
  }

  telemetry(type: string, data: unknown): void {
    this.push('telemetry', type, data);
  }

  career(type: string, data: unknown): void {
    this.push('career', type, data);
  }

  tail(n = 200): LogEntry[] {
    return this.tailBuf.slice(-n);
  }

  private push(kind: LogKind, type: string, data?: unknown): void {
    const e: LogEntry = { t: Math.round(performance.now() - this.start), at: new Date().toISOString(), kind, type, data };
    this.tailBuf.push(e);
    if (this.tailBuf.length > TAIL_SIZE) this.tailBuf.splice(0, this.tailBuf.length - TAIL_SIZE);
    if (this.remote) this.queue.push(e);
  }

  private flush(final: boolean): void {
    if (!this.remote || this.queue.length === 0) return;
    const payload = JSON.stringify({ session: this.session, entries: this.queue });
    this.queue = [];
    if (final && navigator.sendBeacon) {
      navigator.sendBeacon('/__log', new Blob([payload], { type: 'application/json' }));
      return;
    }
    fetch('/__log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, keepalive: true }).catch(() => {
      /* dev-сервер остановлен — события останутся только в tail() */
    });
  }
}

function safeJson(v: unknown): string {
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

export const logger = new GameLogger();
(window as unknown as { __log: GameLogger }).__log = logger;
