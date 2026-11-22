import { build } from 'esbuild';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
const root = process.cwd();
const output = resolve(root, 'web/vendor/code-editor');

const source = (name, filter, replacements) => ({
    name,
    setup(build) {
        build.onLoad({ filter }, async args => {
            let contents = await readFile(args.path, 'utf8');
            for (const [before, after] of replacements) {
                if (!contents.includes(before)) throw new Error(`CodeMirror adaptation no longer matches ${args.path}: ${before}`);
                contents = contents.replace(before, after);
            }
            return { contents, loader: 'js' };
        });
    },
});

const search = source('tuxee-search', /@codemirror[\\/]search[\\/]dist[\\/]index\.js$/, [
    ['wholeWord: false,', 'wholeWord: false,\n            lineOffset: 0,'],
    ['effects.push(EditorView.announce.of(state.phrase("replaced match on line $", state.doc.lineAt(from).number) + "."));', 'effects.push(EditorView.announce.of(state.phrase("replaced match on line $", state.doc.lineAt(from).number + state.facet(searchConfigFacet).lineOffset) + "."));'],
    ['return EditorView.announce.of(`${view.state.phrase("current match")}. ${text} ${view.state.phrase("on line")} ${line.number}.`);', 'return EditorView.announce.of(view.state.phrase("Match on line $1: $2", line.number + view.state.facet(searchConfigFacet).lineOffset, text));'],
]);
const shell = source('tuxee-shell', /@codemirror[\\/]legacy-modes[\\/]mode[\\/]shell\.js$/, [
    ['var commonCommands = [', 'var commonCommands = ["exec", '],
]);
const go = source('tuxee-go', /@codemirror[\\/]legacy-modes[\\/]mode[\\/]go\.js$/, [
    ['if (/[\\d\\.]/.test(ch)) {', 'if (/\\d/.test(ch) || ch == "." && /\\d/.test(stream.peek())) {'],
]);

async function packageFor(input) {
    let dir = dirname(resolve(root, input));
    while (dir !== root) {
        try {
            const manifest = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
            if (manifest.name) return { dir, manifest };
        } catch {}
        dir = dirname(dir);
    }
    return null;
}

for (const file of await readdir(output)) if (file.endsWith('.js')) await rm(join(output, file));
await mkdir(output, { recursive: true });
const bundle = await build({
    absWorkingDir: root,
    entryPoints: ['web/vendor/code-editor/library.ts', 'web/vendor/code-editor/xml.ts'],
    outbase: 'web/vendor/code-editor',
    outdir: 'web/vendor/code-editor',
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    entryNames: '[name]',
    chunkNames: 'chunk-[hash]',
    minify: true,
    metafile: true,
    legalComments: 'eof',
    write: false,
    plugins: [search, shell, go],
});
for (const file of bundle.outputFiles) {
    await mkdir(dirname(file.path), { recursive: true });
    await writeFile(file.path, file.contents);
}

const packages = new Map();
for (const input of Object.keys(bundle.metafile.inputs)) {
    const found = await packageFor(input);
    if (found && (found.manifest.name.startsWith('@codemirror/') || found.manifest.name.startsWith('@lezer/') || ['crelt', 'style-mod'].includes(found.manifest.name))) {
        packages.set(`${found.manifest.name}@${found.manifest.version}`, found);
    }
}
const notices = [];
for (const [name, found] of [...packages].sort(([a], [b]) => a.localeCompare(b))) {
    const files = await readdir(found.dir);
    const license = files.find(file => /^(LICENSE|LICENCE|COPYING)(\.(md|txt))?$/i.test(file));
    if (!license) throw new Error(`No verbatim license file found for ${name}`);
    notices.push(`${name}\n${'='.repeat(name.length)}\n${(await readFile(join(found.dir, license), 'utf8')).trimEnd()}`);
}
if (!notices.length) throw new Error('CodeMirror bundle has no license inventory');
await writeFile(resolve(root, 'third_party/CODEMIRROR-LICENSES.txt'), `${notices.join('\n\n\n')}\n`);
console.log(`Built local CodeMirror bundle (${packages.size} licensed packages).`);
