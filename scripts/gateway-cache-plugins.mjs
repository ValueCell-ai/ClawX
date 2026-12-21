import { closeSync, lstatSync, open, realpathSync } from 'node:fs';
import { resolve, sep } from 'node:path';

// Generated at packaging time from bundled plugins only. Never enumerate the
// user's plugins or reuse a handle for actual validation, hashing or execution.
const names = /* CLAWX_PLUGIN_FILES */ [];
const base = realpathSync.native(import.meta.dirname) + sep;
const deadline = performance.now() + 3000;
let cursor = 0;
let slow = 0;

async function probe(limit) {
  while (cursor < limit && performance.now() < deadline) {
    const file = resolve(base, names[cursor++]);
    try {
      if (!file.startsWith(base) || realpathSync.native(file) !== file || !lstatSync(file).isFile()) continue;
      const start = performance.now();
      await new Promise(done => {
        open(file, 'r', (error, fd) => {
          if (!error) {
            if (performance.now() - start > 3) slow++;
            closeSync(fd);
          }
          done();
        });
      });
    } catch {
      // A missing file is handled by the normal plugin loader.
    }
  }
}

await probe(Math.min(6, names.length));
if (slow >= 2) await Promise.all([probe(names.length), probe(names.length), probe(names.length)]);
