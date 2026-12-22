import { backend, frontend, pnpm, prepareDependencies, run } from './nimi-dependencies.mjs';

const python = prepareDependencies('test');
pnpm(['exec', 'tsc', '-p', 'tsconfig.electron.json', '--outDir', '.nimi/local/test-electron']);
run(process.execPath, ['--experimental-test-module-mocks', '--test', 'tests/workspace-host.test.mjs']);
pnpm(['exec', 'tsc', '--noEmit', '-p', 'tsconfig.json']);
pnpm(['exec', 'rstest', 'run'], frontend);
const pytestEnv = { ...process.env, PYTHONDONTWRITEBYTECODE: '1' };
run(
  python,
  [
    '-B',
    '-X',
    'utf8',
    '-m',
    'pytest',
    '-p',
    'no:cacheprovider',
    '-q',
    'tests/test_model_factory.py',
    'tests/test_managed_models.py',
    'tests/test_voice_input.py',
    'tests/test_authenticated_user_context.py',
    'tests/blocking_io/test_managed_models.py',
    'tests/blocking_io/test_voice_input.py',
  ],
  backend,
  pytestEnv,
);
run(
  python,
  [
    '-B',
    '-X',
    'utf8',
    '-m',
    'pytest',
    '-p',
    'no:cacheprovider',
    '-q',
    'tests/skills/test_ppt_transparency.py',
    'tests/skills/test_ppt_exif_orientation.py',
  ],
  undefined,
  pytestEnv,
);
