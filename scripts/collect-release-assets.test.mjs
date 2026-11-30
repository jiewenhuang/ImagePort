import { afterEach, expect, test } from 'bun:test';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectReleaseAssets } from './collect-release-assets.mjs';

const roots = [];
afterEach(async () => Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))));

test('collects installers and platform-specific checksums while excluding app internals', async () => {
	const root = await mkdtemp(join(tmpdir(), 'imageport-assets-'));
	roots.push(root);
	const bundleDir = join(root, 'bundle');
	await mkdir(join(bundleDir, 'macos', 'ImagePort.app'), { recursive: true });
	await mkdir(join(bundleDir, 'dmg'), { recursive: true });
	await writeFile(join(bundleDir, 'dmg', 'ImagePort.dmg'), 'hello');
	await writeFile(join(bundleDir, 'macos', 'ImagePort.app', 'internal.exe'), 'exclude');
	const outputDir = join(root, 'output');
	expect(await collectReleaseAssets({ bundleDir, outputDir, platform: 'darwin', architecture: 'arm64' })).toEqual([
		'ImagePort.dmg'
	]);
	expect((await readdir(outputDir)).sort()).toEqual(['ImagePort.dmg', 'SHA256SUMS-darwin-arm64.txt']);
	expect(await readFile(join(outputDir, 'SHA256SUMS-darwin-arm64.txt'), 'utf8')).toBe(
		'2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824  ImagePort.dmg\n'
	);
});

test('rejects a build that produced no installers', async () => {
	const root = await mkdtemp(join(tmpdir(), 'imageport-assets-'));
	roots.push(root);
	await expect(collectReleaseAssets({ bundleDir: root, outputDir: join(root, 'output') })).rejects.toThrow(
		'No desktop installers'
	);
});
