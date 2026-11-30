import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, copyFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';

const INSTALLER = /\.(?:dmg|deb|rpm|AppImage|msi|exe)$/i;

export async function collectReleaseAssets({
	bundleDir = resolve('src-tauri/target/release/bundle'),
	outputDir = resolve('artifacts'),
	platform = process.platform,
	architecture = process.arch
} = {}) {
	const paths = [];
	async function visit(directory) {
		for (const entry of await readdir(directory, { withFileTypes: true })) {
			const path = join(directory, entry.name);
			if (entry.isDirectory() && !entry.name.endsWith('.app')) await visit(path);
			else if (entry.isFile() && INSTALLER.test(entry.name)) paths.push(path);
		}
	}
	await visit(bundleDir);
	if (!paths.length) throw new Error('No desktop installers were generated');
	const names = paths.map((path) => basename(path));
	if (new Set(names).size !== names.length) throw new Error('Installer names collide across bundle directories');
	await mkdir(outputDir, { recursive: true });
	const checksums = [];
	for (const path of paths.sort()) {
		const name = basename(path);
		await copyFile(path, join(outputDir, name));
		const hash = createHash('sha256')
			.update(await readFile(path))
			.digest('hex');
		checksums.push(`${hash}  ${name}`);
	}
	await writeFile(join(outputDir, `SHA256SUMS-${platform}-${architecture}.txt`), `${checksums.join('\n')}\n`);
	return names;
}

if (import.meta.main) {
	const names = await collectReleaseAssets();
	console.log(`Collected ${names.length} installers with SHA-256 checksums.`);
}
