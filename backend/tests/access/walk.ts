// Walks the Express app and lists every route with the access guards in front of it, in order. Guards carry their
// rule on `fn.guard` (middleware/permissions.ts sets it), so this reads the rules without calling any middleware.
import type { Express } from 'express';

export interface Guard { kind: string; [k: string]: unknown }
export interface RouteGuards { key: string; guards: Guard[] }

interface Layer { route?: { path: string; methods: Record<string, boolean>; stack: { handle: Fn }[] }; handle: Fn & { stack?: Layer[] }; regexp: RegExp; name: string; path?: string }
type Fn = ((...a: unknown[]) => unknown) & { guard?: Guard };

function mountPath(re: RegExp): string {
  if ((re as RegExp & { fast_slash?: boolean }).fast_slash) return '';
  return re.source.replace(/^\^/, '').replace(/\\\/\?\(\?=\\\/\|\$\)$/, '').replace(/\\\//g, '/');
}

export function routeGuards(app: Express): RouteGuards[] {
  const out: RouteGuards[] = [];
  const walk = (stack: Layer[], prefix: string, inherited: Guard[]) => {
    const above = [...inherited];
    for (const layer of stack) {
      if (layer.route) {
        const guards = [...above, ...layer.route.stack.map((s) => s.handle.guard).filter(Boolean) as Guard[]];
        for (const m of Object.keys(layer.route.methods)) out.push({ key: `${m.toUpperCase()} ${prefix}${layer.route.path}`, guards });
      } else if (layer.name === 'router' && layer.handle.stack) {
        walk(layer.handle.stack, prefix + mountPath(layer.regexp), above);
      } else if (layer.handle.guard) {
        above.push(layer.handle.guard);
      }
    }
  };
  walk((app as unknown as { _router: { stack: Layer[] } })._router.stack, '', []);
  return out;
}
