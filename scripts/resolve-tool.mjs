// Resolve a package from the project's node_modules, or (offline build box) from EXTRA_NODE_MODULES.
import { createRequire } from 'node:module';
import path from 'node:path';
export function requireTool(name) {
  const tries = [path.resolve('node_modules') + '/', ...(process.env.EXTRA_NODE_MODULES || '').split(':').filter(Boolean).map((p) => p.replace(/\/?$/, '/'))];
  for (const base of tries) {
    try { return { mod: createRequire(base + 'noop.js')(name), dir: base }; } catch { /* next */ }
  }
  throw new Error(`Cannot find "${name}". Run "npm install" first.`);
}
