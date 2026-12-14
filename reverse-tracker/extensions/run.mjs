import { EXTENSIONS } from './registry.mjs';
import { runChecks } from './monitor.mjs';

if (await runChecks(Object.values(EXTENSIONS))) process.exitCode = 1;
