// The hosted migration service allocated its own versions. Prepare a temporary
// CLI workdir using those versions without rewriting existing migration history.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const source = fileURLToPath(new URL('../supabase/migrations/', import.meta.url));
const history = {
  '20261024000001_freshloop_schema.sql': [
    '20261224082944',
    'ed2f8d6728503c75d0d630cd6bb2490bd42b4fddd78c67ef2a02141ad11d8bc8',
  ],
  '20261024000002_auth_profiles_and_roles.sql': [
    '20261224083117',
    'cac037ac72853881cc4dc00c8d87b247960219d8a5115df01d1ba964e1333023',
  ],
  '20261224000001_secure_operations.sql': [
    '20261224083213',
    '9e2d9de28f7804415b79c3d6ab4193caf6dec440e5d8029f695017ee36b5dc62',
  ],
  '20261224090000_private_operations_and_indexes.sql': [
    '20261224083413',
    '32a8d5f09af9cc9a4c33a8189427bd1d6f956902875aae472772359a01deed7b',
  ],
  '20261224124540_enforce_workflow_guards.sql': [
    '20261224130213',
    '53076e055a5391b22425c65b5f1466e75b32bb4a5399091cfe88676a21138863',
  ],
  '20261226000003_harden_identity_and_claims.sql': [
    '20261227170921',
    'f216badd3645c2f839d2c5e0d2eaaf73b13b95b9bf8826d683694f023c5b07c4',
  ],
};
const latest = Object.values(history).map(([version]) => version).sort().at(-1);
const files = readdirSync(source)
  .filter((f) => f.endsWith('.sql'))
  .sort();
for (const f of Object.keys(history)) assert.ok(files.includes(f), 'Missing migration ' + f);
const dir = mkdtempSync(join(tmpdir(), 'freshloop-staging-'));
const migrations = join(dir, 'supabase', 'migrations');
mkdirSync(migrations, { recursive: true });
writeFileSync(join(dir, 'supabase', 'config.jsonc'), JSON.stringify({ project_id: 'freshloop-staging' }));
const versions = new Set();
for (const file of files) {
  assert.match(file, /^\d{14}_[a-z0-9_]+\.sql$/);
  const contents = readFileSync(join(source, file));
  const [version, digest] = history[file] || [file.slice(0, 14)];
  if (digest)
    assert.equal(
      createHash('sha256').update(contents).digest('hex'),
      digest,
      'Already applied SQL changed in ' + file
    );
  else assert.ok(version > latest, 'New migrations must follow the staging history');
  assert.ok(!versions.has(version), 'Duplicate migration version ' + version);
  versions.add(version);
  writeFileSync(join(migrations, version + file.slice(14)), contents, { flag: 'wx' });
}
console.log(dir);
