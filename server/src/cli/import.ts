import { runImportCommand } from '../importer/command.js';

const code = await runImportCommand(process.argv.slice(2), process.env, {
  out: (s) => console.log(s),
  err: (s) => console.error(s),
});
process.exit(code);
