import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { locateChunk } from './gateway-layout.mjs';

const anchor = 'const boot = await beginGatewayBootLifecycle(process.env, startedAtMs);';
const overlap = `let boot;
if (process.platform === "win32" && !opts.updateCanary) {
    // [clawx] The first worker during boot is only a scheduling hint.
    // Starting earlier blocks worker creation. The normal import still handles errors.
    const preloadServer = () => { void import("./gateway-prewarm.js").catch(() => {}); };
    process.once("worker", preloadServer);
    try {
        boot = await beginGatewayBootLifecycle(process.env, startedAtMs);
    } finally {
        process.off("worker", preloadServer);
    }
} else {
    boot = await beginGatewayBootLifecycle(process.env, startedAtMs);
}`;

// Only patch the packaged runtime. Keep the normal import in the upstream server:
// a reused worker may not emit an event, and a speculative import can reject.
export function applyGatewayBootOverlap(output) {
  const dist = join(output, 'dist');
  const entry = locateChunk(dist, 'run', text => text.includes(anchor) || text.includes('[clawx] The first worker'));
  const path = join(dist, entry);
  const source = readFileSync(path, 'utf8');
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const replacement = overlap.replaceAll('    ', '\t').replaceAll('\n', newline + '\t\t');
  if (source.includes(replacement) && !source.includes(anchor)) return;
  if (source.split(anchor).length !== 2 || source.includes(replacement)) {
    throw new Error('Unexpected OpenClaw Gateway boot entry');
  }
  writeFileSync(path, source.replace(anchor, () => replacement));
}
