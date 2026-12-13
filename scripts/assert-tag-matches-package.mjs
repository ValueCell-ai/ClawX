#!/usr/bin/env node
/**
 * CI / global release sanity: when building from a version tag, the root
 * package.json "version" must match the tag (without the leading "v").
 *
 * Manual Release runs must also match the version used for the OSS upload.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ref = process.env.GITHUB_REF || '';
const pkgVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
if (process.env.GITHUB_EVENT_NAME === 'workflow_dispatch') {
  if (process.env.RELEASE_VERSION !== pkgVersion) {
    console.error('Manual Release version must match package.json exactly (without a leading v).');
    process.exit(1);
  }
  console.log('[assert-tag-matches-package] Manual release version matches package.json.');
}

if (!ref.startsWith('refs/tags/v')) {
  console.log(
    `[assert-tag-matches-package] Skip: GITHUB_REF is not a version tag (${ref || '(empty)'})`,
  );
  process.exit(0);
}

const tagVersion = ref.slice('refs/tags/v'.length);

if (tagVersion !== pkgVersion) {
  console.error(
    `[assert-tag-matches-package] Mismatch: git tag is "${tagVersion}" but package.json version is "${pkgVersion}".`,
  );
  console.error(
    'Push a commit that sets package.json "version" to match the tag before cutting the release.',
  );
  process.exit(1);
}

console.log(`[assert-tag-matches-package] OK: tag v${tagVersion} matches package.json.`);
