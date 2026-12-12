import fs from 'node:fs';
import { greet } from '../src/index.js';

fs.mkdirSync('dist', { recursive: true });
fs.writeFileSync('dist/out.txt', greet('build') + '\n');
console.log('build ok');
