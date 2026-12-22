import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SolverRequest } from './highs.worker';

class FakeWorker extends EventTarget {
  static last: FakeWorker;
  requests: SolverRequest[] = [];
  terminate = vi.fn();
  constructor() {
    super();
    FakeWorker.last = this;
  }
  postMessage(request: SolverRequest) {
    this.requests.push(request);
  }
  send(data: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
  fail(message?: string) {
    this.dispatchEvent(Object.assign(new Event('error'), { message }));
  }
  answer(index: number) {
    this.send({ requestId: this.requests[index].requestId, solution: { Status: 'Optimal' } });
  }
}

/** The client as it loads in a browser, which it decides when imported. */
async function loadClient() {
  const client = await import('./solverClient');
  return { ...client, worker: FakeWorker.last };
}

describe('solver client in the browser', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubGlobal('window', {});
    vi.stubGlobal('Worker', FakeWorker);
    vi.spyOn(console, 'error').mockImplementation(() => { });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('rejects pending requests if the worker fails to start', async () => {
    const { solveWithHighs, worker } = await loadClient();
    const pending = solveWithHighs('lpp', {});
    worker.fail();
    await expect(pending).rejects.toThrow('Solver worker failed to start');
  });

  it('rejects later requests if the worker failed to start', async () => {
    const { solveWithHighs, worker } = await loadClient();
    worker.fail();
    await expect(solveWithHighs('lpp', {})).rejects.toThrow('Solver worker failed to start');
  });

  it('rejects pending requests on an error once ready, but still answers later ones', async () => {
    const { solveWithHighs, worker } = await loadClient();
    worker.send({ type: 'ready' });
    const pending = solveWithHighs('lpp', {});
    worker.fail('Out of memory');
    await expect(pending).rejects.toThrow('Out of memory');

    const later = solveWithHighs('lpp', {});
    worker.answer(1);
    await expect(later).resolves.toEqual({ Status: 'Optimal' });
  });

  it("rejects pending requests if a response can't be read", async () => {
    const { solveWithHighs, worker } = await loadClient();
    worker.send({ type: 'ready' });
    const pending = solveWithHighs('lpp', {});
    worker.dispatchEvent(new Event('messageerror'));
    await expect(pending).rejects.toThrow("couldn't be read");
  });

  it('rejects pending and later requests when terminated', async () => {
    const { solveWithHighs, terminateWorker, worker } = await loadClient();
    worker.send({ type: 'ready' });
    const pending = solveWithHighs('lpp', {});
    terminateWorker();
    expect(worker.terminate).toHaveBeenCalled();
    await expect(pending).rejects.toThrow('terminated');
    await expect(solveWithHighs('lpp', {})).rejects.toThrow('terminated');
  });
});
