// Finds a feature of features.md in its own files and in upstream's. Without a feature, it says what
// belongs to none yet. With `remove`, it takes out what is the feature's alone. It compares with the
// nightly that was merged last, or with --nightly=COMMIT.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 2 ** 28 });
process.chdir(git("rev-parse", "--show-toplevel").trim());
const lines = (text) => text.split("\n").filter(Boolean);
const options = process.argv.slice(2);
const isOption = (arg) => arg.startsWith("--");
const mergeOfNightly = ["log", "-1", "--grep=^Merge tag 'v.*-nightly", "--format=%P"];
/** The version of T3 Code that this branch builds on. */
const nightly =
  options.find((arg) => arg.startsWith("--nightly="))?.slice("--nightly=".length) ??
  git(...mergeOfNightly)
    .trim()
    .split(" ")[1];
if (!nightly) throw new Error("No merge of a nightly found. Name its commit with --nightly=.");
// What several features need. In a test, the feature that is tested counts more.
const SHARED = ["shared", "waits", "answers"];

const features = fs
  .readFileSync(path.join(__dirname, "features.md"), "utf8")
  .split(/^## /m)
  .flatMap((section) => {
    const [, key] = /^.*? \(`([\w-]+)`\)$/m.exec(section) ?? [];
    const list = (label) => {
      const [, text = ""] =
        new RegExp(`^- ${label}: ([^]*?)(?=\n- |\n\n|$(?![^]))`, "m").exec(section) ?? [];
      return [...text.matchAll(/`([^`]+)`/g)].map(([, item]) => item);
    };
    if (!key) return [];
    return [{ key, files: list("Files"), names: list("Names"), commits: list("Commits") }];
  });

// Our files, and upstream's that we changed.
const changed = lines(
  git("diff", "--name-status", "--no-renames", nightly, "--", "apps/web", "packages", "docs/user"),
)
  .map((line) => line.split("\t"))
  .filter(([, file]) => !file.includes("/i18n/translations/"));
const added = lines(
  git("ls-files", "--others", "--exclude-standard", "--", "apps/web", "packages"),
);
const ownFiles = [...changed.flatMap(([status, file]) => (status === "A" ? file : [])), ...added];
const upstreamFiles = changed.flatMap(([status, file]) => (status === "M" ? file : []));

const stem = (file) =>
  file
    .replace(/^(apps|packages)\/[\w-]+\/src\//, "")
    .replace(/(\.logic)?(\.browser)?(\.test)?\.\w+$/, "");
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isNamedLike = (file, pattern) =>
  new RegExp(`^${escape(pattern).replace("\\*", "[^/]*")}$`).test(stem(file));
const featureOf = new Map(
  ownFiles.map((file) => {
    const patterns = features.flatMap(({ key, files }) =>
      files.map((pattern) => ({ key, pattern })),
    );
    const found = patterns.filter(({ pattern }) => isNamedLike(file, pattern));
    // A file with a name of its own does not go with the rest of its folder.
    return [file, (found.find(({ pattern }) => !pattern.includes("*")) ?? found[0])?.key];
  }),
);

const IMPORT = /^import\s[^;]*?"([^"]+)";/gm;
/** The file of ours that `specifier` means in `file`, if it is one. */
function ownFileOf(specifier, file) {
  let target = specifier.replace(/^~\//, "apps/web/src/");
  const [, name, entry] = /^@t3tools\/([\w-]+)\/(.*)$/.exec(specifier) ?? [];
  if (name && fs.existsSync(`packages/${name}/package.json`)) {
    const manifest = JSON.parse(fs.readFileSync(`packages/${name}/package.json`, "utf8"));
    target = path.join("packages", name, String(manifest.exports[`./${entry}`]));
  } else if (specifier.startsWith(".")) target = path.join(path.dirname(file), specifier);
  const bare = (each) => each.replace(/\.tsx?$/, "");
  return ownFiles.find((own) => bare(own) === bare(target));
}
const importedNames = (statement) =>
  (/\{([^}]*)\}|(\* as \w+)/.exec(statement)?.slice(1).join("") ?? "")
    .split(",")
    .map((name) =>
      name
        .replace(/^\s*(type )?/, "")
        .replace(/^.* as /, "")
        .trim(),
    )
    .filter(Boolean);
const mentions = (text, name) => new RegExp(`(?<![\\w-])${escape(name)}(?![\\w-])`).test(text);

/** Lines next to each other can belong to several features. What is indented goes with the line above. */
function splitAdded(text, start) {
  const indent = Math.min(...text.filter((line) => line.trim()).map((line) => line.search(/\S/)));
  const parts = [];
  let isComment = false;
  text.forEach((line, index) => {
    const goesOn = line.search(/\S/) !== indent || /^\s*([)\]}>?:|&.]|\/>|<\/)/.test(line);
    if (parts.length > 0 && (goesOn || isComment)) parts.at(-1).text.push(line);
    else parts.push({ start: start + index, text: [line], old: [] });
    isComment = /^\s*(\/\/|\/?\*)/.test(line);
  });
  return parts;
}

const commits = lines(
  git("log", "--no-merges", "--format=%H %s", `${nightly}..HEAD`, "--", ...upstreamFiles),
).map((line) => ({ id: line.split(" ")[0], title: line.slice(line.indexOf(" ") + 1) }));
const isTidying = ({ title }) => /^(refactor|style)\b/.test(title);
const tidying = commits.filter(isTidying).flatMap(({ id }) => ["--ignore-rev", id]);

/** Our changes in one of upstream's files, each with the features it belongs to. */
function changesIn(file) {
  const isDoc = file.endsWith(".md");
  const isTest = /\.test\.tsx?$/.test(file);
  const now = fs.readFileSync(file, "utf8");
  const before = git("show", `${nightly}:${file}`);
  const [nowLines, beforeLines] = [now.split("\n"), before.split("\n")];
  const blame = lines(
    git("blame", "-s", ...tidying, "--contents", file, `${nightly}..HEAD`, "--", file),
  );
  const hunks = git("diff", "-U0", "--no-renames", nightly, "--", file);
  const changes = [...hunks.matchAll(/^@@ -(\d+),?(\d*) \+(\d+),?(\d*) @@/gm)].flatMap((hunk) => {
    const [from, removed, to, inserted] = hunk.slice(1).map((n) => (n === "" ? 1 : Number(n)));
    const start = inserted === 0 ? to : to - 1;
    const text = nowLines.slice(start, start + inserted);
    if (removed === 0 && isDoc)
      return text.map((line, index) => ({ start: start + index, text: [line], old: [] }));
    if (removed === 0) return splitAdded(text, start);
    return [{ start, text, old: beforeLines.slice(from - 1, from - 1 + removed) }];
  });

  const names = new Map();
  const learn = (name, key) => names.set(name, new Set(names.get(name)).add(key));
  for (const feature of features) feature.names.forEach((name) => learn(name, feature.key));
  for (const own of ownFiles) learn(path.basename(own), featureOf.get(own));
  for (const [statement, specifier] of now.matchAll(IMPORT)) {
    const own = ownFileOf(specifier, file);
    if (own)
      [specifier, ...importedNames(statement)].forEach((name) => learn(name, featureOf.get(own)));
  }
  // Such as the path in a `vi.mock` of a test.
  for (const [, specifier] of now.matchAll(/"((?:\.|~|@t3tools)\/[^"]+|\.\.\/[^"]+)"/g)) {
    const own = ownFileOf(specifier, file);
    if (own) learn(specifier, featureOf.get(own));
  }
  const isAbout = ({ text, old }, name) =>
    mentions(text.join("\n"), name) !== mentions(old.join("\n"), name);
  const byName = (change) =>
    new Set([...names].flatMap(([name, keys]) => (isAbout(change, name) ? [...keys] : [])));
  const byListedName = (change) =>
    features.flatMap(({ key, names }) => (names.some((name) => isAbout(change, name)) ? key : []));
  const byCommit = ({ start, text }) => {
    const written = blame.slice(start, start + text.length).map((line) => line.split(" ")[0]);
    const wrote = (commit) =>
      written.some((each) => !each.startsWith("^") && each.startsWith(commit));
    return new Set(features.flatMap((feature) => (feature.commits.some(wrote) ? feature.key : [])));
  };
  const tagged = changes.map((change) => {
    // A test can use several features, and it goes with the one it was written for.
    const isTold = (isDoc || isTest) && byCommit(change).size > 0;
    let keys = isTold ? new Set(isTest ? byListedName(change) : []) : byName(change);
    // Where ours stands in place of upstream's, taking out one feature must not take another along.
    if (isTold || keys.size === 0 || keys.has("shared") || change.old.length > 0)
      keys = new Set([...keys, ...byCommit(change)]);
    if (isTest && [...keys].some((key) => !SHARED.includes(key)))
      SHARED.forEach((key) => keys.delete(key));
    return { ...change, file, keys: [...keys] };
  });
  // Such as an import that came or went with what the other changes do.
  const wordsOf = ({ text, old }) => {
    const [ours, theirs] = [text, old].map(
      (part) => new Set(part.join("\n").match(/\b[A-Za-z_$][\w$]*/g)),
    );
    return [
      ...[...ours].filter((word) => !mentions(before, word)),
      ...[...theirs].filter((word) => !mentions(now, word)),
    ];
  };
  return tagged.map((change) => {
    if (change.keys.length > 0) return change;
    const placed = tagged.filter(({ keys }) => keys.length > 0);
    const words = new Set(isDoc ? [] : wordsOf(change));
    const others = placed.filter((other) => wordsOf(other).some((word) => words.has(word)));
    const distance = ({ start }) => Math.abs(start - change.start);
    if (others.length === 0)
      others.push(...placed.sort((a, b) => distance(a) - distance(b)).slice(0, 1));
    return { ...change, keys: [...new Set(others.flatMap(({ keys }) => keys))] };
  });
}

const all = upstreamFiles.filter((file) => /\.(tsx?|css|json|md)$/.test(file)).flatMap(changesIn);
const show = ({ file, start, text, old }) => {
  const line =
    text.find((each) => each.trim()) ?? (old.length > 0 ? `(gone) ${old[0]}` : "(empty)");
  return `  ${file}:${start + 1}  ${line.trim().slice(0, 100)}`;
};

function overview() {
  const lost = ownFiles.filter((file) => !featureOf.get(file));
  const loose = all.filter(({ keys }) => keys.length === 0);
  const listed = features.flatMap((feature) => feature.commits);
  const unlisted = commits.filter(
    (commit) =>
      /^(feat|fix)\b/.test(commit.title) && !listed.some((start) => commit.id.startsWith(start)),
  );
  const found = [
    ...lost.map((file) => `  ${file}`),
    ...loose.map(show),
    ...unlisted.map(({ id, title }) => `  ${id.slice(0, 10)} ${title}`),
  ];
  if (found.length === 0) return console.log("Every change belongs to a feature.");
  console.log(["These belong to no feature yet:", ...found].join("\n"));
  process.exitCode = 1;
}

/** Drops the imports that a file no longer needs, and brings back those of `before` that it does need. */
function tidyImports(file, before) {
  const now = fs.readFileSync(file, "utf8");
  const body = now.replace(IMPORT, "");
  const present = new Set(
    [...now.matchAll(IMPORT)].flatMap(([statement]) => importedNames(statement)),
  );
  const missing = [...before.matchAll(IMPORT)].flatMap(([statement, specifier]) =>
    importedNames(statement).flatMap((name) => {
      if (!mentions(body, name) || present.has(name)) return [];
      present.add(name);
      return `import { ${name} } from "${specifier}";\n`;
    }),
  );
  const next = now.replace(IMPORT, (statement) => {
    const names = importedNames(statement);
    const unused = names.filter((name) => !mentions(body, name));
    if (unused.length === names.length && names.length > 0) return "";
    return unused.reduce(
      (left, name) => left.replace(new RegExp(`(type )?\\b${name}\\b,?\\s*`), ""),
      statement,
    );
  });
  const at = next.search(IMPORT);
  fs.writeFileSync(file, next.slice(0, at) + missing.join("") + next.slice(at));
}

const isIn = (keys, wanted) => keys.some((key) => wanted.includes(key));
const isOnlyIn = (keys, wanted) => keys.length > 0 && keys.every((key) => wanted.includes(key));

function remove(wanted) {
  const isMine = ({ keys }) => isOnlyIn(keys, wanted);
  for (const file of ownFiles) if (wanted.includes(featureOf.get(file))) fs.rmSync(file);
  for (const file of new Set(all.filter(isMine).map((change) => change.file))) {
    const ours = fs.readFileSync(file, "utf8");
    const text = ours.split("\n");
    // `tidyImports` sees which of our imports are still needed.
    const imports = [...ours.matchAll(IMPORT)].map(({ 0: statement, index }) => {
      const start = ours.slice(0, index).split("\n").length - 1;
      return [start, start + statement.split("\n").length];
    });
    const isImport = ({ start, old }) =>
      old.length === 0 && imports.some(([from, to]) => start >= from && start < to);
    const changes = all.filter((change) => change.file === file && isMine(change));
    for (const change of changes.filter((each) => !isImport(each)).reverse())
      text.splice(change.start, change.text.length, ...change.old);
    fs.writeFileSync(file, text.join("\n"));
    if (/\.tsx?$/.test(file)) tidyImports(file, `${git("show", `${nightly}:${file}`)}\n${ours}`);
  }
}

/** Our other files that import something of these features. */
const usersOf = (wanted) =>
  ownFiles.filter((file) => {
    if (wanted.includes(featureOf.get(file))) return false;
    const imports = [...fs.readFileSync(file, "utf8").matchAll(IMPORT)];
    return imports.some(([, from]) => wanted.includes(featureOf.get(ownFileOf(from, file))));
  });

function main(args) {
  const wanted = args.filter((arg) => arg !== "remove" && !isOption(arg));
  if (wanted.length === 0) return overview();
  const unknown = wanted.find((key) => !features.some((feature) => feature.key === key));
  if (unknown) throw new Error(`features.md has no feature "${unknown}".`);
  const print = (title, list) => list.length > 0 && console.log(`${title}\n${list.join("\n")}\n`);
  const own = ownFiles.filter((file) => wanted.includes(featureOf.get(file)));
  const users = usersOf(wanted);
  const alone = all.filter(({ keys }) => isOnlyIn(keys, wanted));
  const mixed = all.filter(({ keys }) => isIn(keys, wanted) && !isOnlyIn(keys, wanted));
  if (args.includes("remove")) remove(wanted);
  console.log(`Compared with the nightly ${nightly}\n`);
  print(
    "Its own files:",
    own.map((file) => `  ${file}`),
  );
  print("Its places in upstream's files:", alone.map(show));
  print(
    "By hand: places that it shares with another feature",
    mixed.map((change) => `${show(change)}  [${change.keys.join(", ")}]`),
  );
  print(
    "By hand: our other files that use it",
    users.map((file) => `  ${file}`),
  );
}

main(options);
