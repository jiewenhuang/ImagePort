import { describe, expect, test } from 'bun:test';
import type { SaveDialogOptions } from '@tauri-apps/plugin-dialog';
import { imageDownloadFileName } from '$lib/domain/download';
import { dataUrlToBytes } from './image-files';
import { imageSaveFilter, saveBytesWithDialog } from './native-download';

describe('native download helpers', () => {
	for (const [type, suggested] of [
		['image/gif', 'photo.gif'],
		['image/avif', 'photo']
	]) {
		test(`preserves the confirmed path for ${type}`, async () => {
			const dataUrl = `data:${type};base64,R0lGODlh`;
			const { bytes, mime } = dataUrlToBytes(dataUrl);
			const fileName = imageDownloadFileName('photo', dataUrl);
			expect(fileName).toBe(suggested);
			let dialogs = 0;
			const chosen = type === 'image/gif' ? '/tmp/photo.gif' : '/tmp/user-selected.avif';
			await saveBytesWithDialog({
				fileName,
				filter: imageSaveFilter(mime),
				bytes,
				save: async ({ filters }) => {
					expect(++dialogs).toBe(1);
					expect(filters).toBe(undefined);
					return chosen;
				},
				write: async (path, data) => {
					expect(path).toBe(chosen);
					expect(data).toEqual(bytes);
				}
			});
		});
	}
	test('confirms the corrected filename before writing when the dialog omits the extension', async () => {
		const filter = { name: 'JPEG 图片', extensions: ['jpg', 'jpeg'] };
		const dialogs: SaveDialogOptions[] = [];
		const writes: string[] = [];
		const saved = await saveBytesWithDialog({
			fileName: 'imageport.jpg',
			filter,
			bytes: new Uint8Array([1]),
			save: async (dialog) => {
				dialogs.push(dialog);
				return dialogs.length === 1 ? '/tmp/photo' : '/tmp/photo.JPEG';
			},
			write: async (path) => {
				writes.push(path);
			}
		});

		expect(saved).toBe(true);
		expect(dialogs.map(({ defaultPath, filters }) => [defaultPath, filters])).toEqual([
			['imageport.jpg', [filter]],
			['/tmp/photo.jpg', [filter]]
		]);
		expect(writes).toEqual(['/tmp/photo.JPEG']);
	});

	test('cancels without writing either path if the corrected name is declined', async () => {
		const result = await saveBytesWithDialog({
			fileName: 'imageport.png',
			filter: { name: 'PNG 图片', extensions: ['png'] },
			bytes: new Uint8Array([1]),
			save: async ({ defaultPath }) => (defaultPath === 'imageport.png' ? '/tmp/image' : null),
			write: async () => {
				throw new Error('should not write');
			}
		});
		expect(result).toBe(false);
	});

	test('returns false when the user cancels the save dialog', async () => {
		const result = await saveBytesWithDialog({
			fileName: 'imageport.png',
			bytes: new Uint8Array([1, 2, 3]),
			save: async () => null,
			write: async () => {
				throw new Error('should not write');
			}
		});

		expect(result).toBe(false);
	});

	test('writes bytes to the selected path', async () => {
		const writes: Array<{ path: string; bytes: number[] }> = [];
		const result = await saveBytesWithDialog({
			fileName: 'imageport.png',
			bytes: new Uint8Array([1, 2, 3]),
			save: async () => '/tmp/imageport.png',
			write: async (path, bytes) => {
				writes.push({ path, bytes: [...bytes] });
			}
		});

		expect(result).toBe(true);
		expect(writes).toEqual([{ path: '/tmp/imageport.png', bytes: [1, 2, 3] }]);
	});
});
