// Update only changed modules in an independent copy of the already-built backend.
import fs from 'node:fs';
import ts from 'typescript';
const out = 'backend/build-5d';
if (!fs.existsSync(out)) fs.cpSync('backend/build', out, { recursive: true });
fs.writeFileSync(out + '/.gitignore', '*\n');
for (const file of [
  'features/current/current-sync',
  'features/current/current-scheduler',
  'predictions',
  'prediction-context',
]) {
  const src = fs.readFileSync('backend/src/' + file + '.ts', 'utf8');
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  });
  fs.writeFileSync(out + '/' + file + '.js', outputText);
}
