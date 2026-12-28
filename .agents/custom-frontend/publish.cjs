// publish.cjs TAG [--compare] [options for git commit]: puts the build in apps/web/dist into the private repository that
// the user pulls from. TAG is the nightly it is made for. It takes only a build that passed finished.cjs, and stops at the
// first thing that isn't as it should be. With --compare it changes nothing and lists what is different there.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { fingerprint, isPublished, stampFile } = require("./build.cjs");

const PRIVATE = "leoisl/t3code-custom-frontend";
const URL_OF_PRIVATE = `https://github.com/${PRIVATE}.git`;
const BRANCH = "claude/dreamy-gates-hb6sy1";
/** What belongs to that repository itself. */
const KEPT = [".git", "README.md", ".gitattributes"];
/** These can differ between two computers that build the same commit: an order, and Electron's licence text. */
const HARMLESS = [".vite/manifest.json", "third-party-licenses.json", "VERSION.txt"];

const root = path.resolve(__dirname, "../..");
const dist = path.join(root, "apps/web/dist");
const call = (file, args, cwd = root) =>
  execFileSync(file, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const git = (...args) => call("git", args);
const must = (isTrue, otherwise) => {
  if (!isTrue) throw new Error(otherwise);
};
const isIn = (commit, other) => {
  try {
    git("merge-base", "--is-ancestor", commit, other);
    return true;
  } catch {
    return false;
  }
};

function main() {
  const [tag, ...options] = process.argv.slice(2);
  const isComparing = options.includes("--compare");
  must(
    /^v\d+\.\d+\.\d+-nightly\.\d+\.\d+$/.test(tag ?? ""),
    "publish.cjs TAG, such as v0.1.19-nightly.20261228.6911",
  );
  must(isIn(`refs/tags/${tag}`, "HEAD"), `${tag} is not merged here`);
  must(fs.existsSync(path.join(dist, "index.html")), "there is no build in apps/web/dist");
  // T3 Code's trademark policy forbids a public build.
  must(
    call("gh", ["api", `repos/${PRIVATE}`, "--jq", ".private"]) === "true",
    `${PRIVATE} is not private`,
  );

  let commit = git("rev-parse", "HEAD");
  if (!isComparing) {
    must(fs.existsSync(stampFile(root)), "no build has passed finished.cjs here");
    const passed = JSON.parse(fs.readFileSync(stampFile(root), "utf8"));
    must(
      passed.build === fingerprint(dist),
      "apps/web/dist is not the build that passed finished.cjs",
    );
    commit = passed.commit;
    git("fetch", "--quiet", "origin", BRANCH);
    must(isIn(commit, "FETCH_HEAD"), `push ${commit.slice(0, 10)} to ${BRANCH} first`);
  }

  const copy = fs.mkdtempSync(path.join(fs.realpathSync("/tmp"), "t3-publish-"));
  const inCopy = (...args) => call("git", args, copy);
  try {
    git("clone", "--quiet", "--depth", "1", "--branch", "main", URL_OF_PRIVATE, copy);
    must(inCopy("rev-parse", "--show-toplevel") === copy, "the clone is not where it should be");
    must(inCopy("config", "remote.origin.url") === URL_OF_PRIVATE, "the clone has another origin");
    const before = fs.readFileSync(path.join(copy, "VERSION.txt"), "utf8").trimEnd();
    for (const name of fs.readdirSync(copy))
      if (!KEPT.includes(name)) fs.rmSync(path.join(copy, name), { recursive: true });
    fs.cpSync(dist, copy, { recursive: true, filter: isPublished });
    const version = tag.slice(1);
    fs.writeFileSync(
      path.join(copy, "VERSION.txt"),
      `T3 Code custom frontend
Built: ${new Date().toISOString().slice(0, 10)}
Commit: ${commit.slice(0, 10)} of https://github.com/leoisl/t3code/pull/28
Made for: T3 Code nightly ${version}
`,
    );
    inCopy("add", "--all", "--force", ".");
    const changed = inCopy("diff", "--cached", "--name-only").split("\n").filter(Boolean);
    const important = changed.filter((file) => !HARMLESS.includes(file));
    if (isComparing) {
      console.log(
        `${before}\n\n${important.length} files are different there${important.length > 0 ? ", such as" : ""}`,
      );
      console.log(important.slice(0, 20).join("\n"));
      return important.length === 0;
    }
    const message = `Build of leoisl/t3code ${commit.slice(0, 10)} for T3 Code nightly ${version}`;
    // Nobody is there to unlock a signing key.
    inCopy("-c", "commit.gpgsign=false", "commit", "--quiet", "-m", message, ...options);
    inCopy("push", "--quiet", "origin", "HEAD:main");
    const [there] = inCopy("ls-remote", "origin", "refs/heads/main").split("\t");
    must(there === inCopy("rev-parse", "HEAD"), "the push did not arrive");
    console.log(`published ${there.slice(0, 7)}: ${message}, ${important.length} files changed`);
    return true;
  } finally {
    fs.rmSync(copy, { recursive: true, force: true });
  }
}

try {
  process.exitCode = main() ? 0 : 1;
} catch (error) {
  console.error(String(error.stderr || error.message || error).trim());
  process.exitCode = 1;
}
