import { describe, expect, test } from 'bun:test';
import type { SaveDialogOptions } from '@tauri-apps/plugin-dialog';
import { saveBytesWithDialog } from './native-download';

describe('native download helpers', () => {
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
