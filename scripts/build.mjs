import { cp, mkdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';

const source = path.resolve('public');
const output = path.resolve('dist');
const required = ['index.html', 'styles.css', 'js/app.js'];

for (const file of required) {
  const info = await stat(path.join(source, file));
  if (!info.isFile()) throw new Error(`Missing required asset: ${file}`);
}

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp(source, output, { recursive: true });
console.log(`Build complete: ${output}`);
