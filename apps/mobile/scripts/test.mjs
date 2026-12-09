import { spawnSync } from 'node:child_process';
import { readdirSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
const win = process.platform === 'win32';

// Compile the schedule model and the timetable modules the app imports.
const sources = [
  'src/schedule.ts',
  'src/demo.ts',
  'src/timetable/calendar.ts',
  'src/timetable/types.ts',
  'src/timetable/normalization.ts',
  'src/timetable/dateParser.ts',
  'src/timetable/timeParser.ts',
  'src/timetable/semanticParser.ts',
  'src/timetable/dictionary.ts',
  'src/timetable/parser.ts',
  'src/timetable/nano.ts',
  'src/timetable/validation.ts',
  'src/timetable/index.ts',
  'src/cloud/mapping.ts',
  'src/cloud/policy.ts',
];
const compile = spawnSync(
  win ? 'tsc.cmd' : 'tsc',
  [...sources, '--outDir', '.test-build', '--target', 'ES2022', '--module', 'commonjs', '--strict', '--skipLibCheck'],
  { stdio: 'inherit', shell: win },
);
if (compile.status !== 0) process.exit(compile.status || 1);
writeFileSync('.test-build/package.json', '{"type":"commonjs"}');

const tests = readdirSync('tests')
  .filter(name => name.endsWith('.test.cjs'))
  .map(name => `tests/${name}`);

const run = spawnSync(process.execPath, ['--test', ...tests], { stdio: 'inherit' });
process.exit(run.status ?? 1);
