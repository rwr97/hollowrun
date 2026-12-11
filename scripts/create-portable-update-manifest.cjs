const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const repositoryRoot = path.resolve(__dirname, '..');
const packageJson = JSON.parse(fs.readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8'));

async function hashFile(filePath) {
  const hash = crypto.createHash('sha512');
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk);
  return hash.digest('base64');
}

function portableArtifactCandidates(version) {
  // Prefer hyphenated names. Keep legacy dotted/spaced candidates for older local builds.
  return [
    `HollowRun-${version}.exe`,
    `HollowRun.${version}.exe`,
    `HollowRun ${version}.exe`
  ];
}

exports.default = async function createPortableUpdateManifest(buildResult) {
  const version = String(packageJson.version || '');
  const candidates = portableArtifactCandidates(version);
  const portablePath = buildResult.artifactPaths.find(
    artifactPath => candidates.includes(path.basename(artifactPath))
  );
  if (!portablePath) {
    throw new Error(`Could not find the portable executable for version ${version}.`);
  }

  const file = `HollowRun-${version}.exe`;
  const stat = fs.statSync(portablePath);
  const manifest = {
    schemaVersion: 1,
    version,
    file,
    size: stat.size,
    sha512: await hashFile(portablePath),
    url: `https://github.com/rwr97/hollowrun/releases/latest/download/${encodeURIComponent(file)}`
  };
  const manifestPath = path.join(buildResult.outDir, 'portable-update.json');
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(`Created the portable update manifest for HollowRun ${version}.`);
  return [manifestPath];
};
