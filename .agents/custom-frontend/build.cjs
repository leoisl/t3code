// What finished.cjs of the verify skill and publish.cjs both have to know about a build.
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

/** The files the user gets: all but the source maps. */
exports.isPublished = (file) => !file.endsWith(".map");

/** Changes with every byte of those files. */
exports.fingerprint = (folder) => {
  const hash = createHash("sha256");
  const files = fs
    .readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && exports.isPublished(entry.name))
    .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)))
    .sort();
  for (const file of files)
    hash.update(`${file}\0`).update(fs.readFileSync(path.join(folder, file)));
  return hash.digest("hex");
};

/** Where finished.cjs notes the build that passed: in git's own folder, so it is never committed. */
exports.stampFile = (root) =>
  path.resolve(
    root,
    execFileSync("git", ["rev-parse", "--git-path", "custom-frontend-passed.json"], {
      cwd: root,
      encoding: "utf8",
    }).trim(),
  );
