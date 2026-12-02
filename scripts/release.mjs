// Builds the store package: a production copy of the extension in build/, checked, then zipped
// to release/hc-capture-intel-<version>.zip. The working files stay set up for development.
//
//   npm run release                            asks for the version, then builds, checks and zips
//   npm run release -- --version 26.12.1       same, without asking (for scripts and CI)
//   npm run release -- --version 26.12.1 --yes also skips the confirmation
//   npm run release:check                      build and check the current version, no zip
//
// Versions are YY.M.N: year, month, and the release number within that month. The prompt
// suggests the next one (today's month, numbered on from the last release), Enter accepts it.
// The new version is written to manifest.json only once the zip has been written, so a failed
// release leaves the working files as they were.
//
// What changes in the copy:
//   config.js      ENV becomes "production" (API at api.hellocyberlab.io, DEBUG off)
//   manifest.json  host permissions for localhost and plain http are removed
//
// The build stops, with nothing zipped, if any check fails: a localhost address left in a file,
// DEBUG on, an http host permission, a file the manifest or popup points at that is missing, or
// a version the stores won't accept.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILD = path.join(ROOT, 'build');
const RELEASE = path.join(ROOT, 'release');

// What ships. Everything else (node_modules, scripts, the Tailwind sources, README) stays out.
const INCLUDE = ['manifest.json', 'config.js', 'assets', 'background', 'content', 'popup'];
const EXCLUDE = new Set(['popup/src']);

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const assumeYes = args.includes('--yes') || args.includes('-y');
const versionArg = (() => {
    const index = args.indexOf('--version');
    if (index !== -1) return args[index + 1];
    return args.find((arg) => arg.startsWith('--version='))?.split('=')[1];
})();
const problems = [];
const fail = (message) => problems.push(message);

const rel = (file) => path.relative(BUILD, file).split(path.sep).join('/');

function copyInto(source, target) {
    const relative = path.relative(ROOT, source).split(path.sep).join('/');
    if (EXCLUDE.has(relative)) return;

    if (fs.statSync(source).isDirectory()) {
        fs.mkdirSync(target, { recursive: true });
        for (const entry of fs.readdirSync(source)) copyInto(path.join(source, entry), path.join(target, entry));
    } else {
        fs.copyFileSync(source, target);
    }
}

function listFiles(dir) {
    return fs.readdirSync(dir, { withFileTypes: true })
        .flatMap((entry) => (entry.isDirectory()
            ? listFiles(path.join(dir, entry.name))
            : [path.join(dir, entry.name)]))
        .sort();
}

/* ------------------------------------------------------------------ */
/* Production settings                                                 */
/* ------------------------------------------------------------------ */

function setProductionConfig() {
    const file = path.join(BUILD, 'config.js');
    const source = fs.readFileSync(file, 'utf8');
    const pattern = /const ENV = "(development|production)";/g;
    const matches = source.match(pattern) ?? [];

    if (matches.length !== 1) {
        fail(`config.js: expected one line like  const ENV = "development";  and found ${matches.length}. Update scripts/release.mjs if the file changed shape.`);
        return;
    }
    fs.writeFileSync(file, source.replace(pattern, 'const ENV = "production";'));
}

function setProductionManifest(version) {
    const file = path.join(BUILD, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    manifest.version = version;
    const isDevHost = (pattern) => /^http:\/\//.test(pattern) || /localhost|127\.0\.0\.1/.test(pattern);

    for (const key of ['host_permissions', 'optional_host_permissions']) {
        if (Array.isArray(manifest[key])) manifest[key] = manifest[key].filter((pattern) => !isDevHost(pattern));
    }
    fs.writeFileSync(file, `${JSON.stringify(manifest, null, 4)}\n`);
    return manifest;
}

/* ------------------------------------------------------------------ */
/* Checks                                                              */
/* ------------------------------------------------------------------ */

async function checkConfig() {
    // Loaded as an ES module from its text, as the browser does (package.json says CommonJS)
    const source = fs.readFileSync(path.join(BUILD, 'config.js'), 'utf8');
    const { CONFIG } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

    if (!CONFIG) return fail('config.js: CONFIG is not defined for production.');
    if (CONFIG.DEBUG !== false) fail('config.js: DEBUG must be false in production.');
    if (!/^https:\/\//.test(CONFIG.API_ENDPOINT ?? '')) fail(`config.js: API_ENDPOINT must be https, got "${CONFIG.API_ENDPOINT}".`);
    return CONFIG;
}

/** Chrome and Firefox: one to four dot-separated integers, each 0-65535, no leading zeros. */
const isStoreVersion = (version) => {
    const parts = String(version ?? '').split('.');
    return parts.length >= 1 && parts.length <= 4
        && parts.every((part) => /^(0|[1-9]\d{0,4})$/.test(part) && Number(part) <= 65535);
};

function checkManifest(manifest) {
    if (!isStoreVersion(manifest.version)) fail(`manifest.json: "${manifest.version}" is not a version the stores accept (e.g. 26.11.2).`);

    for (const pattern of manifest.host_permissions ?? []) {
        if (!pattern.startsWith('https://')) fail(`manifest.json: host permission "${pattern}" is not https.`);
    }

    // Every file the manifest points at must be in the package
    const referenced = [
        manifest.action?.default_popup,
        manifest.background?.service_worker,
        ...Object.values(manifest.icons ?? {}),
        ...Object.values(manifest.action?.default_icon ?? {})
    ].filter(Boolean);
    for (const file of referenced) {
        if (!fs.existsSync(path.join(BUILD, file))) fail(`manifest.json points at ${file}, which is not in the package.`);
    }
}

function checkPopup() {
    const html = fs.readFileSync(path.join(BUILD, 'popup', 'popup.html'), 'utf8');
    for (const [, ref] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
        if (/^(https?:|mailto:|#)/.test(ref)) continue;
        if (!fs.existsSync(path.join(BUILD, 'popup', ref))) fail(`popup.html points at ${ref}, which is not in the package.`);
    }
}

function checkNoDevLeftovers() {
    for (const file of listFiles(BUILD)) {
        if (!/\.(js|json|html|css)$/.test(file)) continue;
        const text = fs.readFileSync(file, 'utf8');
        const lines = text.split(/\r?\n/);
        lines.forEach((line, index) => {
            // The development settings may stay in config.js, unused; nowhere else
            if (rel(file) === 'config.js') return;
            if (/localhost|127\.0\.0\.1/.test(line)) fail(`${rel(file)}:${index + 1} still mentions a local address.`);
        });
    }
}

/* ------------------------------------------------------------------ */
/* Zip (stored paths use forward slashes, as the stores require)       */
/* ------------------------------------------------------------------ */

function dosDateTime(date) {
    const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
    const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
    return { time, day };
}

function writeZip(files, target) {
    const { time, day } = dosDateTime(new Date());
    const locals = [];
    const centrals = [];
    let offset = 0;

    for (const file of files) {
        const name = Buffer.from(rel(file), 'utf8');
        const data = fs.readFileSync(file);
        const deflated = zlib.deflateRawSync(data, { level: 9 });
        const useDeflate = deflated.length < data.length;
        const body = useDeflate ? deflated : data;
        const crc = zlib.crc32(data);

        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0x0800, 6); // UTF-8 names
        local.writeUInt16LE(useDeflate ? 8 : 0, 8);
        local.writeUInt16LE(time, 10);
        local.writeUInt16LE(day, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(body.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(name.length, 26);
        locals.push(local, name, body);

        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0x0800, 8);
        central.writeUInt16LE(useDeflate ? 8 : 0, 10);
        central.writeUInt16LE(time, 12);
        central.writeUInt16LE(day, 14);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(body.length, 20);
        central.writeUInt32LE(data.length, 24);
        central.writeUInt16LE(name.length, 28);
        central.writeUInt32LE(offset, 42);
        centrals.push(central, name);

        offset += local.length + name.length + body.length;
    }

    const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(centralSize, 12);
    end.writeUInt32LE(offset, 16);

    fs.writeFileSync(target, Buffer.concat([...locals, ...centrals, end]));
}

/* ------------------------------------------------------------------ */
/* Version                                                             */
/* ------------------------------------------------------------------ */

/** Negative, zero or positive, comparing each number in turn (26.11.10 > 26.11.9). */
const compareVersions = (a, b) => {
    const left = a.split('.').map(Number);
    const right = b.split('.').map(Number);
    for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
        const diff = (left[i] ?? 0) - (right[i] ?? 0);
        if (diff) return diff;
    }
    return 0;
};

const zipPathFor = (version) => path.join(RELEASE, `hc-capture-intel-${version}.zip`);

/**
 * The version to offer: the current one if it hasn't been zipped yet (bumped by hand), otherwise
 * the next YY.M.N release: numbered on within the current month, or .1 in a new month.
 */
function suggestVersion(current, today = new Date()) {
    if (!fs.existsSync(zipPathFor(current))) return current;

    const year = today.getFullYear() % 100;
    const month = today.getMonth() + 1;
    const [y, m, n] = current.split('.').map(Number);
    const next = y === year && m === month ? `${year}.${month}.${(n || 0) + 1}` : `${year}.${month}.1`;
    // A version from the future (or another scheme) still gets something newer than itself
    return compareVersions(next, current) > 0 ? next : `${current.split('.').slice(0, 2).join('.')}.${(n || 0) + 1}`;
}

/** Why a version can't be released, or null when it can. */
function versionProblem(version, current) {
    if (!isStoreVersion(version)) return `"${version}" is not a valid version. Use numbers like 26.11.3.`;
    if (compareVersions(version, current) < 0) return `${version} is older than the current version ${current}. The stores only accept newer versions.`;
    if (fs.existsSync(zipPathFor(version))) return `${version} was already released (${path.relative(ROOT, zipPathFor(version))}). Choose a newer version.`;
    return null;
}

/** Asks for the version, or takes --version. Returns null when the user cancels. */
async function chooseVersion(current) {
    const suggested = suggestVersion(current);

    if (versionArg !== undefined) {
        const problem = versionProblem(versionArg, current);
        if (problem) throw new Error(problem);
        return versionArg;
    }

    if (!process.stdin.isTTY) {
        throw new Error(`No terminal to ask for the version. Run: npm run release -- --version ${suggested}`);
    }

    const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
        console.log(`Current version: ${current}`);
        for (;;) {
            const answer = (await prompt.question(`Release version [${suggested}]: `)).trim();
            const version = answer || suggested;
            const problem = versionProblem(version, current);
            if (problem) {
                console.log(`  ${problem}`);
                continue;
            }
            if (assumeYes) return version;

            const confirm = (await prompt.question(`Release ${version}? This updates manifest.json and writes the zip. [Y/n] `)).trim().toLowerCase();
            if (confirm === '' || confirm === 'y' || confirm === 'yes') return version;
            if (confirm === 'n' || confirm === 'no') return null;
        }
    } finally {
        prompt.close();
    }
}

/** Writes the version into the working manifest.json, changing only that line. */
function saveVersion(version) {
    const file = path.join(ROOT, 'manifest.json');
    const source = fs.readFileSync(file, 'utf8');
    const pattern = /("version"\s*:\s*")[^"]*(")/;
    if (!pattern.test(source)) throw new Error('manifest.json has no "version" line to update.');
    fs.writeFileSync(file, source.replace(pattern, `$1${version}$2`));
}

/* ------------------------------------------------------------------ */

async function main() {
    const current = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8')).version;
    const version = checkOnly ? current : await chooseVersion(current);
    if (version === null) {
        console.log('Release cancelled, nothing changed.');
        return;
    }

    fs.rmSync(BUILD, { recursive: true, force: true });
    fs.mkdirSync(BUILD, { recursive: true });
    for (const entry of INCLUDE) copyInto(path.join(ROOT, entry), path.join(BUILD, entry));

    setProductionConfig();
    const manifest = setProductionManifest(version);

    const config = problems.length ? null : await checkConfig();
    checkManifest(manifest);
    checkPopup();
    checkNoDevLeftovers();

    if (problems.length) {
        console.error(`\nRelease stopped, nothing was zipped:\n${problems.map((p) => `  - ${p}`).join('\n')}\n`);
        process.exit(1);
    }

    const files = listFiles(BUILD);
    console.log(`Production build of ${manifest.name} ${manifest.version} in build/ (${files.length} files)`);
    console.log(`  API_ENDPOINT  ${config.API_ENDPOINT}`);
    console.log(`  DEBUG         ${config.DEBUG}`);
    console.log(`  hosts         ${(manifest.host_permissions ?? []).join(', ')}`);

    if (checkOnly) {
        console.log('Checks passed (--check: no zip written).');
        return;
    }

    fs.mkdirSync(RELEASE, { recursive: true });
    const zipPath = zipPathFor(manifest.version);
    writeZip(files, zipPath);

    // Only now, so a failed release leaves manifest.json as it was
    if (version !== current) {
        saveVersion(version);
        console.log(`manifest.json updated: ${current} -> ${version}. Commit it with the release.`);
    }
    console.log(`Ready to upload: ${path.relative(ROOT, zipPath)} (${Math.round(fs.statSync(zipPath).size / 1024)} KB)`);
}

main().catch((error) => {
    console.error(`\n${error.message}\n`);
    process.exit(1);
});
