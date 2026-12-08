declare module 'bun:test' {
	export function beforeEach(fn: () => void): void;
	export function afterEach(fn: () => void): void;
	export function describe(name: string, fn: () => void): void;
	export function test(name: string, fn: () => void | Promise<void>): void;
	export const expect: {
		<T>(actual: T): {
			toBe(expected: T): void;
			toEqual(expected: unknown): void;
		};
	};
}
