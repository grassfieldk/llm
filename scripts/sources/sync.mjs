import { execFileSync } from "node:child_process";
import { cp, copyFile, mkdir, mkdtemp, readdir, rename, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const instructions = path.join(root, "custom/agents.md");
const skillsRoot = path.join(root, "skills");
const home = process.env.HOME || process.env.USERPROFILE;

if (!home) {
  throw new Error("ホームディレクトリを特定できません");
}

async function getWindowsHome() {
  if (process.env.LLM_SYNC_WINDOWS_HOME) {
    return path.resolve(process.env.LLM_SYNC_WINDOWS_HOME);
  }

  if (process.platform === "win32") {
    return process.env.USERPROFILE;
  }

  if (!process.env.WSL_DISTRO_NAME) {
    return undefined;
  }

  const windowsWorkingDirectory = execFileSync("wslpath", ["-u", "C:\\Windows"], {
    encoding: "utf8",
  }).trim();
  const encodedWindowsProfile = execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($env:USERPROFILE))",
    ],
    { cwd: windowsWorkingDirectory, encoding: "ascii" },
  ).trim();

  if (!encodedWindowsProfile) {
    throw new Error("Windows のユーザーディレクトリを取得できません");
  }

  const windowsProfile = Buffer.from(encodedWindowsProfile, "base64").toString("utf16le");
  return execFileSync("wslpath", ["-u", windowsProfile], {
    encoding: "utf8",
  }).trim();
}

const homes = [home];
const windowsHome = await getWindowsHome();
if (windowsHome && path.resolve(windowsHome) !== path.resolve(home)) {
  homes.push(windowsHome);
}

const skillEntries = await readdir(skillsRoot, { withFileTypes: true });
const skillNames = [];
for (const entry of skillEntries) {
  if (!entry.isDirectory()) continue;
  const skillPath = path.join(skillsRoot, entry.name);
  try {
    if ((await stat(path.join(skillPath, "SKILL.md"))).isFile()) {
      skillNames.push(entry.name);
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

const destinations = [
  { directory: ".codex", instructionFile: "AGENTS.md", sharedSkills: true },
  { directory: ".claude", instructionFile: "CLAUDE.md" },
  { directory: ".copilot", instructionFile: "copilot-instructions.md" },
  { directory: ".agents" },
];

for (const targetHome of homes) {
  for (const destination of destinations) {
    const targetDirectory = path.join(targetHome, destination.directory);
    await mkdir(targetDirectory, { recursive: true });
    if (destination.instructionFile) {
      await copyFile(
        instructions,
        path.join(targetDirectory, destination.instructionFile),
      );
    }

    if (destination.sharedSkills) continue;

    const targetSkills = path.join(targetDirectory, "skills");
    await mkdir(targetSkills, { recursive: true });
    for (const skillName of skillNames) {
      await cp(
        path.join(skillsRoot, skillName),
        path.join(targetSkills, skillName),
        { recursive: true, force: true },
      );
    }
  }

  let backupDirectory;
  for (const skillName of skillNames) {
    const legacySkill = path.join(targetHome, ".codex/skills", skillName);
    try {
      await stat(legacySkill);
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    backupDirectory ??= await mkdtemp(path.join(targetHome, ".codex/skills-backup-"));
    await rename(legacySkill, path.join(backupDirectory, skillName));
  }
  if (backupDirectory) {
    console.log(`重複する旧スキルを ${backupDirectory} へ退避しました`);
  }
}

console.log(
  `${homes.length} 環境へ指示を ${destinations.filter((destination) => destination.instructionFile).length} ツール、${skillNames.length} 個のスキルを ${destinations.length} ツールに同期しました`,
);
