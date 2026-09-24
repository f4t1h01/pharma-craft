#!/usr/bin/env node
// Claude Code PreToolUse hook (Bash|PowerShell). Any git/gh command that writes to or
// switches onto `test` or `prod` gets a mandatory human confirmation, even in bypass mode.
// See docs/git-workflow.md for why.

import { readFileSync } from 'node:fs';

let input = {};
try {
  input = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  process.exit(0);
}
const cmd = String(input?.tool_input?.command ?? '');
if (!/\b(git|gh)\b/.test(cmd)) process.exit(0);

// a branch name as a whole ref token: " prod", ":prod", "=prod", quoted — but not "feat/test-x"
const ref = (b) => `(?:^|[\\s:='"])${b}(?=$|[\\s'";&|])`;
const verbs = String.raw`\bgit\b[^;&|\n]*\b(push|checkout|switch|merge|rebase|reset|branch|update-ref|tag)\b[^;&|\n]*`;
const ghPr = String.raw`\bgh\s+pr\b[^;&|\n]*(--base|-B)\b[^;&|\n]*`;

function touches(b) {
  return new RegExp(`${verbs}${ref(b)}`).test(cmd) || new RegExp(`${ghPr}${ref(b)}`).test(cmd);
}

let reason = null;
if (touches('prod')) {
  reason =
    'PROD: в prod код идёт только в самом конце проекта и только по явному решению команды. ' +
    'Если пользователь сказал "залей в прод", он мог иметь в виду просто "запушь в репо" (dev). ' +
    'Сначала уточни в чате, подтверди только если это точно финальный релиз.';
} else if (touches('test')) {
  reason =
    'TEST: ветка test = то, что крутится на тестовом сервере. Продвигать dev -> test можно только ' +
    'по явной просьбе участника команды. После этого владелец сервера сам делает pull и перезапуск Docker.';
}

if (reason) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
        permissionDecisionReason: reason,
      },
    }),
  );
}
process.exit(0);
