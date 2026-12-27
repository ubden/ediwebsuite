import type { Router } from '../router.ts';
import { aboutRoutes } from './about.ts';
import { accountRoutes } from './account.ts';
import { workRoutes } from './work.ts';
import { messageRoutes } from './messages.ts';
import { connectionRoutes } from './connections.ts';
import { setupRoutes } from './setup.ts';

export function registerRoutes(r: Router): void {
  accountRoutes(r);
  messageRoutes(r);
  workRoutes(r);
  connectionRoutes(r);
  setupRoutes(r);
  aboutRoutes(r);
}
