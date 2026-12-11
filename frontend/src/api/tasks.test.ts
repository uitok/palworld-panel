import { describe, expect, it } from 'vitest';
import { mapJob, mapJobs, mapJobStatus } from './tasks';

describe('task dto mapping', () => {
  it('maps backend job statuses to frontend statuses', () => {
    expect(mapJobStatus('queued')).toBe('waiting');
    expect(mapJobStatus('completed')).toBe('success');
    expect(mapJobStatus('running')).toBe('running');
    expect(mapJobStatus('failed')).toBe('failed');
    expect(mapJobStatus('paused')).toBe('running');
    expect(mapJobStatus('canceled')).toBe('failed');
  });

  it('prefers a wire completion time and uses the last update for older terminal jobs', () => {
    const updated_at = '2026-01-01T12:00:00Z';
    const finished_at = '2026-01-01T11:59:00Z';

    expect(mapJob({ status: 'completed', updated_at, finished_at }).finished_at).toBe(finished_at);
    expect(mapJob({ status: 'failed', updated_at }).finished_at).toBe(updated_at);
    expect(mapJob({ status: 'running', updated_at }).finished_at).toBeUndefined();
    expect(mapJob({ status: 'failed' }).finished_at).toBeUndefined();
  });

  it('treats null and non-array job payloads as empty arrays', () => {
    expect(mapJobs(null)).toEqual([]);
    expect(mapJobs({ ok: true })).toEqual([]);
  });
});
