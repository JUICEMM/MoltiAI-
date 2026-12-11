import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';

export const SECRET_ENV: 'WORKER_SHARED_SECRET';
export const MIN_SECRET_LENGTH: number;

export interface WorkerConfig {
  secret: string | null;
  allowedOrigins: string[];
  publicHealth: boolean;
  maxFileBytes: number;
  maxBodyBytes: number;
  maxJsonBytes: number;
  maxFiles: number;
}

export interface Denied {
  ok: false;
  status: number;
  body: { ok: false; error: { code: string; message: string } };
}
export type Decision = { ok: true; preflight?: boolean; publicHealth?: boolean } | Denied;

export function readWorkerConfig(env?: Readonly<Record<string, string | undefined>>): WorkerConfig;
export function safeEqual(a: string, b: string): boolean;
export function bearerToken(header: unknown): string | null;
export function corsHeaders(origin: string | undefined, config: WorkerConfig): Record<string, string>;
export function authorizeWorkerRequest(
  request: { method?: string; pathname: string; headers: IncomingHttpHeaders },
  config: WorkerConfig,
): Decision;
export function sendDenied(req: IncomingMessage, res: ServerResponse, decision: Denied, config: WorkerConfig): void;

export const IMAGE_EXT: ReadonlySet<string>;
export const VIDEO_EXT: ReadonlySet<string>;
export const AUDIO_EXT: ReadonlySet<string>;
export function sniffMedia(buf: Uint8Array | null | undefined): string | null;
export function isAllowedUpload(field: string, filename: string, head: Uint8Array): boolean;
export function findInvalidUploads(entries: { field: string; filePath: string }[]): Promise<string[]>;
export function busboyLimits(config: WorkerConfig): Record<string, number>;

export class WorkerHttpError extends Error {
  constructor(status: number, code: string, message: string);
  status: number;
  code: string;
}
export function errorResponse(error: unknown): { status: number; body: Denied['body'] };
