import { runAddUserCommand } from './addUserCommand.js';

process.exitCode = await runAddUserCommand(process.argv.slice(2), process.env, {
  out: (s) => console.log(s),
  err: (s) => console.error(s),
});
