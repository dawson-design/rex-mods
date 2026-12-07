// Writes a mod's skill where coding agents look for skills, so the agent you talk to knows how
// to set the mod up. rex-bots and rex-prs each write their own at every start of the installed
// program, as an upgrade can change it.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Where Claude looks for skills, and where other agents do.
const SKILL_FOLDERS = [".claude/skills", ".agents/skills"];

/**
 * Writes a skill over what's there, in every folder agents look in.
 * @param home the home folder.
 * @param name the skill's name, which is also its folder's.
 * @param text SKILL.md's text.
 * @throws when a folder or file can't be written, as Node does.
 */
export function installSkill(home: string, name: string, text: string) {
  for (const folder of SKILL_FOLDERS) {
    mkdirSync(join(home, folder, name), { recursive: true });
    writeFileSync(join(home, folder, name, "SKILL.md"), text);
  }
}
