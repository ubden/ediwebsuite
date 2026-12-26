import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { expect, test } from 'vitest';

test('no test can open a port for other computers', async () => {
  const ways: ((s: ReturnType<typeof createServer>, done: () => void) => void)[] = [
    (s, done) => s.listen(0, done), (s, done) => s.listen(0, '0.0.0.0', done), (s, done) => s.listen({ port: 0 }, done), (s, done) => s.listen({ port: 0, host: '0.0.0.0' }, done), (s, done) => s.listen({ port: 0, host: '::' }, done), (s, done) => s.listen(done),
  ];
  for (const way of ways) {
    const s = createServer(); await new Promise<void>((done) => way(s, done));
    expect((s.address() as AddressInfo).address).toBe('127.0.0.1'); await new Promise((done) => s.close(done));
  }
});
