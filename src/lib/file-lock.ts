import { randomUUID } from 'node:crypto';
import { link, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';

/** Who holds a lock: the process, its host, and a token that tells this holding apart from any other. */
type LockOwner = { pid: number; host: string; token: string };

const DEFAULT_WAIT_MS = 10_000;
const RETRY_MS = 25;

function parseOwner(text: string): LockOwner | null {
  try {
    const value = JSON.parse(text) as Partial<LockOwner> | null;
    return value && typeof value.pid === 'number' && typeof value.host === 'string' && typeof value.token === 'string'
      ? { pid: value.pid, host: value.host, token: value.token }
      : null;
  } catch {
    return null;
  }
}

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

/** The owner written in a lock file; 'missing' when there is no file, null when the file names no owner. */
async function readOwner(file: string): Promise<LockOwner | null | 'missing'> {
  try {
    return parseOwner(await readFile(file, 'utf8'));
  } catch (error) {
    if (isMissing(error)) {
      return 'missing';
    }
    throw error;
  }
}

async function removeIfPresent(file: string): Promise<void> {
  try {
    await unlink(file);
  } catch (error) {
    if (!isMissing(error)) {
      throw error;
    }
  }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to another user.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Removes the lock of a dead owner. The lock is first moved aside, then checked: when another process replaced it
 * after it was inspected, the moved lock is that successor's and is put back. If yet another process locked in the
 * moment between the move and the put-back, the successor's lock cannot be put back (see withFileLock).
 */
async function takeOver(lockPath: string, inspected: LockOwner): Promise<void> {
  const aside = `${lockPath}.${randomUUID()}.taken`;
  try {
    await rename(lockPath, aside);
  } catch (error) {
    if (isMissing(error)) {
      return;
    }
    throw error;
  }
  const moved = await readOwner(aside);
  if (moved === 'missing' || moved?.token !== inspected.token) {
    try {
      await link(aside, lockPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error;
      }
    }
  }
  await removeIfPresent(aside);
}

/**
 * Runs fn while this process holds the lock file lockPath, so that processes that use the same lock file run fn one
 * at a time. The lock file is created complete in one step (a hard link of a written file) and names its owner.
 *
 * A lock is taken over only when its owner is on this host and its process has died; a lock of a live process, or of
 * a process on another host, is waited for, however old it is. Release removes the lock only while it still holds
 * this holding's token. Not covered: a pid reused by a new process makes a dead owner look alive (the wait then
 * times out), and when three processes take over one dead lock at the same moment, two of them can hold it at once.
 */
export async function withFileLock<T>(
  lockPath: string,
  fn: () => Promise<T>,
  options: { waitMs?: number } = {},
): Promise<T> {
  const me: LockOwner = { pid: process.pid, host: hostname(), token: randomUUID() };
  const draft = `${lockPath}.${me.token}.draft`;
  const deadline = Date.now() + (options.waitMs ?? DEFAULT_WAIT_MS);
  await writeFile(draft, JSON.stringify(me), { flag: 'wx' });
  try {
    for (;;) {
      try {
        await link(draft, lockPath);
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
          throw error;
        }
      }
      const owner = await readOwner(lockPath);
      if (owner === 'missing') {
        continue;
      }
      if (owner && owner.host === me.host && !isProcessAlive(owner.pid)) {
        await takeOver(lockPath, owner);
        continue;
      }
      if (Date.now() > deadline) {
        const holder = owner ? `process ${owner.pid} on ${owner.host}` : 'an unknown owner (the file names none)';
        throw new Error(
          `Timed out after ${options.waitMs ?? DEFAULT_WAIT_MS} ms waiting for the lock ${lockPath}, held by ${holder}. If no such process runs, delete the file.`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  } finally {
    await removeIfPresent(draft);
  }
  try {
    return await fn();
  } finally {
    const owner = await readOwner(lockPath);
    if (owner !== 'missing' && owner?.token === me.token) {
      await removeIfPresent(lockPath);
    }
  }
}
