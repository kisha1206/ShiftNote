// Runs every test file in this folder, one after another. Usage: node tests/run.js [appDir]
const { spawnSync } = require('child_process');
const fs = require('fs'), path = require('path');
const files = fs.readdirSync(__dirname).filter(f => f.endsWith('.test.js')).sort();
const only = process.argv.slice(2).filter(a => a.endsWith('.test.js'));
let failed = [];
for (const f of only.length ? only : files) {
  console.log(`\n=== ${f} ===`);
  const r = spawnSync(process.execPath, [path.join(__dirname, f)], { stdio: 'inherit', timeout: 600000 });
  if (r.status !== 0) failed.push(f);
}
console.log(failed.length ? `\nFAILED: ${failed.join(', ')}` : '\nAll test files passed.');
process.exit(failed.length ? 1 : 0);
