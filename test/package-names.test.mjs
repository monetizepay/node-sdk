import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('no file in the packed npm package contains the old product name outside legal text', () => {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const raw = execFileSync(npm, ['pack', '--dry-run', '--json'], {
    cwd: root,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  const packed = JSON.parse(raw);
  assert.ok(Array.isArray(packed) && packed.length === 1 && Array.isArray(packed[0].files));
  const files = packed[0].files.map((entry) => entry.path);
  assert.ok(files.some((p) => p.startsWith('dist/')), 'packed package must include dist/');

  for (const rel of files) {
    // Legal notices and historical release notes keep the legal entity name and past history.
    if (rel === 'LICENSE' || rel === 'NOTICE' || rel === 'CHANGELOG.md') continue;

    const text = readFileSync(join(root, rel), 'utf8');
    if (rel === 'package.json') {
      const pkg = JSON.parse(text);
      assert.equal(pkg.author, 'ZeroPoint LLC');
      delete pkg.author;
      assert.ok(
        !/zeropoint/i.test(JSON.stringify(pkg)),
        'package.json contains old product name outside author',
      );
      continue;
    }

    if (rel === 'README.md') {
      const licenseIdx = text.indexOf('\n## License');
      assert.ok(licenseIdx !== -1, 'README.md must have a ## License section');
      const beforeLicense = text.slice(0, licenseIdx);
      assert.ok(
        !/zeropoint/i.test(beforeLicense),
        'README.md contains old product name outside the License section',
      );
      continue;
    }

    assert.ok(
      !/zeropoint/i.test(text),
      `packed file ${rel} contains the old product name`,
    );
  }
});
