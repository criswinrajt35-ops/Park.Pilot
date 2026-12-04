import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface StoredOperatorCredential {
  salt: string;
  hash: string;
  claimedAt: string;
}

export interface StoredOperatorAccount {
  email: string;
  fullName: string;
  salt: string;
  hash: string;
  recoveryKeySalt: string;
  recoveryKeyHash: string;
  createdAt: string;
}

export interface PersistedAuthSnapshot {
  version: 1;
  claimedOperator: StoredOperatorCredential | null;
  recoveredOperator: StoredOperatorCredential | null;
  claimedRecoveryKey: StoredOperatorCredential | null;
  accounts: Record<string, StoredOperatorAccount>;
}

const KV_AUTH_KEY = 'park_pilot:auth_state:v1';

function resolveDataFilePath(): string {
  const localDir = path.resolve(process.cwd(), '.park-pilot-data');
  try {
    fs.mkdirSync(localDir, { recursive: true });
    const testFile = path.join(localDir, '.write-check');
    fs.writeFileSync(testFile, 'ok', 'utf8');
    fs.unlinkSync(testFile);
    return path.join(localDir, 'auth-store.json');
  } catch {
    return path.join(os.tmpdir(), 'park-pilot-auth-store.json');
  }
}

const DATA_FILE_PATH = resolveDataFilePath();

function getKvConfig(): { url: string; token: string } | null {
  const rawUrl =
    process.env.KV_REST_API_URL?.trim() || process.env.UPSTASH_REDIS_REST_URL?.trim() || '';
  const token =
    process.env.KV_REST_API_TOKEN?.trim() || process.env.UPSTASH_REDIS_REST_TOKEN?.trim() || '';
  if (!rawUrl || !token) return null;

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.')
    ) {
      return null;
    }
    return { url: rawUrl.replace(/\/+$/, ''), token };
  } catch {
    return null;
  }
}

export function isRemoteKvConfigured(): boolean {
  return Boolean(getKvConfig());
}

export function createEmptySnapshot(): PersistedAuthSnapshot {
  return {
    version: 1,
    claimedOperator: null,
    recoveredOperator: null,
    claimedRecoveryKey: null,
    accounts: {}
  };
}

function normalizeSnapshot(raw: unknown): PersistedAuthSnapshot {
  if (!raw || typeof raw !== 'object') return createEmptySnapshot();
  const obj = raw as Partial<PersistedAuthSnapshot>;
  const accounts: Record<string, StoredOperatorAccount> = {};
  if (obj.accounts && typeof obj.accounts === 'object') {
    for (const [email, acct] of Object.entries(obj.accounts)) {
      if (
        acct &&
        typeof acct.email === 'string' &&
        typeof acct.fullName === 'string' &&
        typeof acct.salt === 'string' &&
        typeof acct.hash === 'string' &&
        typeof acct.recoveryKeySalt === 'string' &&
        typeof acct.recoveryKeyHash === 'string'
      ) {
        accounts[email.toLowerCase()] = acct;
      }
    }
  }
  return {
    version: 1,
    claimedOperator: obj.claimedOperator ?? null,
    recoveredOperator: obj.recoveredOperator ?? null,
    claimedRecoveryKey: obj.claimedRecoveryKey ?? null,
    accounts
  };
}

export function readAuthSnapshotFromDiskSync(): PersistedAuthSnapshot {
  try {
    if (!fs.existsSync(DATA_FILE_PATH)) {
      return createEmptySnapshot();
    }
    const content = fs.readFileSync(DATA_FILE_PATH, 'utf8');
    if (!content.trim()) return createEmptySnapshot();
    return normalizeSnapshot(JSON.parse(content));
  } catch {
    return createEmptySnapshot();
  }
}

export function writeAuthSnapshotToDisk(snapshot: PersistedAuthSnapshot): void {
  try {
    const dir = path.dirname(DATA_FILE_PATH);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${DATA_FILE_PATH}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(snapshot), 'utf8');
    fs.renameSync(tmpPath, DATA_FILE_PATH);
  } catch {
    // Non-fatal in constrained serverless sandboxes
  }
}

export async function readAuthSnapshotFromKv(): Promise<PersistedAuthSnapshot | null> {
  const kv = getKvConfig();
  if (!kv) return null;

  try {
    const res = await fetch(`${kv.url}/get/${encodeURIComponent(KV_AUTH_KEY)}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${kv.token}`
      }
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { result?: string | null };
    if (!data?.result) return null;
    return normalizeSnapshot(JSON.parse(data.result));
  } catch {
    return null;
  }
}

export async function writeAuthSnapshotToKv(snapshot: PersistedAuthSnapshot): Promise<void> {
  const kv = getKvConfig();
  if (!kv) return;

  try {
    await fetch(`${kv.url}/set/${encodeURIComponent(KV_AUTH_KEY)}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${kv.token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(JSON.stringify(snapshot))
    });
  } catch {
    // Non-fatal fallback to disk/cookie persistence
  }
}
