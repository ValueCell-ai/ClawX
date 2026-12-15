'use strict';

const { appendFileSync } = require('node:fs');

// Only an explicit alpha or beta prerelease opts out of Windows signing.
// Branch names and the legacy Windows Build Test version input are irrelevant.
function windowsPreviewChannel(version) {
  const [withoutBuildMetadata] = version.split('+');
  return /^\d+\.\d+\.\d+-(alpha|beta)(?:\.[0-9A-Za-z-]+)*$/.exec(withoutBuildMetadata)?.[1] ?? null;
}

module.exports = { windowsPreviewChannel };

if (require.main === module) {
  const { version } = require('../package.json');
  const mode = windowsPreviewChannel(version) ? 'unsigned' : 'signed';
  console.log(`Windows package ${version}: ${mode}`);
  appendFileSync(process.env.GITHUB_OUTPUT, `mode=${mode}\n`);
}
