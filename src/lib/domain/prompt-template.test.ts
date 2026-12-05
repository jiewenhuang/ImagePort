import { describe, expect, test } from 'bun:test';
import { buildPromptVariants, fillPromptTemplate, getPromptVariables } from './prompt-template';

describe('prompt composition', () => {
	test('uses one field per distinct variable and inserts values literally', () => {
		const template = '{{ 主体 }} · {{背景}}\n{{主体}}';
		expect(getPromptVariables(template)).toEqual(['主体', '背景']);
		expect(
			fillPromptTemplate(
				template,
				new Map([
					['主体', '$& {{背景}}'],
					['背景', '蓝色']
				])
			)
		).toBe('$& {{背景}} · 蓝色\n$& {{背景}}');
	});
	test('previews exactly one prompt per nonempty variant line', () => {
		expect(buildPromptVariants('主体\n构图', '红色\r\n\n 蓝色 ')).toEqual([
			{ label: '红色', prompt: '主体\n构图\n红色' },
			{ label: '蓝色', prompt: '主体\n构图\n蓝色' }
		]);
		expect(buildPromptVariants('', '红色')).toEqual([]);
	});
});
