import { existsSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { root, run, prepareDependencies } from './nimi-dependencies.mjs';

const python = prepareDependencies('development');
const stage = mkdtempSync(path.join(root, '.nimi/local/skills-stage-'));
const destination = path.join(root, '.nimi/local/development-skills');
const skills = path.join(stage, 'skills');
const previous = path.join(stage, 'previous');
run(python, ['-I', '-B', '-X', 'utf8', path.join(root, 'scripts/stage_nimi_skills.py'), skills]);
if (existsSync(destination)) renameSync(destination, previous);
try {
  renameSync(skills, destination);
} catch (error) {
  if (existsSync(previous)) renameSync(previous, destination);
  throw error;
}
rmSync(stage, { recursive: true });
