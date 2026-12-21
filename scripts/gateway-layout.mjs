import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Bundler content hashes and short export aliases change even between patch
// releases. Multiple chunks can have the same stem (e.g. re-export facades).
export function chunkName(name) {
  return name.replace(/-[\w-]{8}(?=\.mjs$)/, '-*');
}

export function locateChunk(dist, stem, match) {
  const candidates = readdirSync(dist, { withFileTypes: true })
    .filter(f => f.isFile() && /^[\w.-]+\.mjs$/.test(f.name) &&
      (f.name === stem + '.mjs' || (f.name.startsWith(stem + '-') &&
        /^[\w-]+\.mjs$/.test(f.name.slice(stem.length + 1)))))
    .map(f => f.name)
    .filter(name => match(readFileSync(join(dist, name), 'utf8')));
  if (candidates.length !== 1) {
    throw new Error('Unexpected OpenClaw ' + stem + ' layout, expected one matching chunk, found ' +
      candidates.length + ' ' + candidates.join(', '));
  }
  return candidates[0];
}

// Only accept single identifier bindings. Never inject code from a match.
function bindings(list) {
  return list.split(',').flatMap(s => {
    const m = s.trim().match(/^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/);
    return m ? [[m[1], m[2] ?? m[1]]] : [];
  });
}

export function resolveExport(source, local) {
  const found = [...source.matchAll(/^\s*export\s*\{([^{}]*)\}\s*;/gm)]
    .flatMap(m => bindings(m[1])).filter(([name]) => name === local);
  if (found.length !== 1) throw new Error('Expected a unique OpenClaw export for ' + local);
  return found[0][1];
}

export function directoryImports(api) {
  const names = ['listTelegramDirectoryPeersFromConfig', 'listTelegramDirectoryGroupsFromConfig',
    'normalizeTelegramMessagingTarget'];
  const imports = [...api.matchAll(/^\s*import\s*\{([^{}]*)\}\s*from\s*["']\.\.\/\.\.\/([\w-]+\.mjs)["']/gm)]
    .flatMap(([, list, file]) => bindings(list).map(([symbol, name]) => ({ file, symbol, name })));
  const exports = [...api.matchAll(/^\s*export\s*\{([^{}]*)\}\s*;/gm)].flatMap(m => bindings(m[1]));
  const lines = [];
  for (const name of names) {
    const exported = exports.filter(([, external]) => external === name);
    if (exported.length !== 1) return;
    const found = imports.filter(x => x.name === exported[0][0]);
    if (found.length !== 1) return;
    const { file, symbol } = found[0];
    lines.push('export { ' + symbol + ' as ' + name + ' } from "./' + file + '";');
  }
  return lines.join('\n');
}
