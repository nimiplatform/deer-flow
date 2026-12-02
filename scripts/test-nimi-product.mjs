import { backend, frontend, pnpm, prepareDependencies, run } from './nimi-dependencies.mjs';

const python = prepareDependencies('test');
pnpm(['exec', 'tsc', '--noEmit', '-p', 'tsconfig.electron.json']);
pnpm(['exec', 'tsc', '--noEmit', '-p', 'tsconfig.json']);
pnpm(['exec', 'rstest', 'run'], frontend);
run(
  python,
  [
    '-m',
    'pytest',
    '-q',
    'tests/test_model_factory.py',
    'tests/test_managed_models.py',
    'tests/test_voice_input.py',
    'tests/test_authenticated_user_context.py',
    'tests/blocking_io/test_managed_models.py',
    'tests/blocking_io/test_voice_input.py',
  ],
  backend,
);
run(python, [
  '-m',
  'pytest',
  '-q',
  'tests/skills/test_ppt_transparency.py',
  'tests/skills/test_ppt_exif_orientation.py',
]);
