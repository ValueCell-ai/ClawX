'use strict';

const { appendFileSync } = require('node:fs');

// Only an explicit alpha or beta prerelease opts out of Windows signing.
// The ref controls permission to sign, never the package channel.
function windowsPreviewChannel(version) {
  const [withoutBuildMetadata] = version.split('+');
  return /^\d+\.\d+\.\d+-(alpha|beta)(?:\.[0-9A-Za-z-]+)*$/.exec(withoutBuildMetadata)?.[1] ?? null;
}

module.exports = { windowsPreviewChannel };

if (require.main === module) {
  const { version } = require('../package.json');
  const mode = windowsPreviewChannel(version) ? 'unsigned' : 'signed';
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== '--require-default-branch')) {
    throw new Error('Unexpected Windows signing policy argument');
  }
  if (mode === 'signed' && args[0] === '--require-default-branch') {
    const { GITHUB_REF, DEFAULT_BRANCH } = process.env;
    if (!DEFAULT_BRANCH || GITHUB_REF !== 'refs/heads/' + DEFAULT_BRANCH) {
      throw new Error('Windows Build Test requires the default branch for signed packages. Merge first or test an alpha or beta version.');
    }
  }
  console.log(`Windows package ${version}: ${mode}`);
  appendFileSync(process.env.GITHUB_OUTPUT, `mode=${mode}\n`);
}
