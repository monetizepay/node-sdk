// Build: ESM and declarations with tsc, a CommonJS bundle with esbuild, the declarations copied
// beside the CommonJS bundle (with a package.json marking that folder commonjs).
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const versionSource = readFileSync(join(root, 'src', 'version.ts'), 'utf8');
const match = /VERSION = '([^']+)'/.exec(versionSource);
if (!match || match[1] !== pkg.version) {
  console.error(`src/version.ts (${match?.[1]}) does not match package.json (${pkg.version}).`);
  process.exit(1);
}

const dist = join(root, 'dist');
rmSync(dist, { recursive: true, force: true });
execFileSync(process.execPath, [join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.json'],
  { cwd: root, stdio: 'inherit' });
const { build } = await import('esbuild');
await build({
  entryPoints: [join(root, 'src', 'index.ts')], bundle: true, platform: 'node', format: 'cjs',
  target: 'node18', outfile: join(dist, 'cjs', 'index.js'), logLevel: 'warning',
});

// CommonJS consumers: `require('@monetizepay/node')` returns the module object, and
// `require('@monetizepay/node').MonetizePay` is the class.
function copyDeclarations(from, to) {
  for (const name of readdirSync(from)) {
    const source = join(from, name);
    const target = join(to, name);
    if (statSync(source).isDirectory()) {
      mkdirSync(target, { recursive: true });
      copyDeclarations(source, target);
    } else if (name.endsWith('.d.ts')) {
      cpSync(source, target);
    }
  }
}
copyDeclarations(join(dist, 'esm'), join(dist, 'cjs'));
writeFileSync(join(dist, 'cjs', 'package.json'), '{\n  "type": "commonjs"\n}\n');
console.log(`built ${pkg.name}@${pkg.version}`);
