import { breedingApi, BreedingWaitAbortedError, type BreedingAccess } from '../api/breeding';
import { isJobDone } from '../api/tasks';
import type { Job } from '../types';

const waitTimeoutMs = 30 * 60_000;

// The page's stream and manual controls ask for a fresh snapshot of the active job.
export function watchBreedingJob(job: Job, access: BreedingAccess, signal: AbortSignal, onUpdate: (job: Job) => void) {
  let resolve!: (job: Job) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<Job>((onComplete, onError) => {
    resolve = onComplete;
    reject = onError;
  });
  const request = new AbortController();
  let settled = false;
  let inFlight: Promise<void> | undefined;
  let refreshQueued = false;
  const deadline = setTimeout(() => {
    stop();
    reject(new Error('等待配种任务完成超时'));
  }, waitTimeoutMs);

  function stop() {
    settled = true;
    clearTimeout(deadline);
    signal.removeEventListener('abort', onAbort);
    request.abort();
  }

  function onAbort() {
    stop();
    reject(new BreedingWaitAbortedError());
  }

  const refresh = () => {
    if (settled) return;
    if (inFlight) {
      refreshQueued = true;
      return inFlight;
    }
    inFlight = breedingApi.job(job.id, access, request.signal).then((next) => {
      if (settled) return;
      onUpdate(next);
      if (isJobDone(next)) {
        stop();
        resolve(next);
      }
    }).catch((error: unknown) => {
      if (settled) return;
      stop();
      reject(error);
    }).finally(() => {
      inFlight = undefined;
      if (refreshQueued) {
        refreshQueued = false;
        return refresh();
      }
    });
    return inFlight;
  };

  if (signal.aborted) {
    onAbort();
  } else if (isJobDone(job)) {
    stop();
    resolve(job);
  } else {
    signal.addEventListener('abort', onAbort, { once: true });
    void refresh();
  }

  return { promise, refresh };
}
