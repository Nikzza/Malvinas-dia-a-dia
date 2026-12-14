const { spawnSync } = require("node:child_process");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
function run(modulePath, args) {
  const result = spawnSync(process.execPath, [require.resolve(modulePath), ...args], {
    cwd: root,
    stdio: "inherit"
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run("typescript/bin/tsc", ["-p", "tsconfig.json", "--noEmit"]);
run(path.join(path.dirname(require.resolve("vite/package.json")), "bin/vite.js"), ["build"]);
run("typescript/bin/tsc", ["-p", "tsconfig.electron.json"]);
run("electron-builder/cli.js", ["--win", "nsis", "--x64", "--publish", "never"]);
