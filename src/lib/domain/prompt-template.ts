const variablePattern = /\{\{\s*([^{}\r\n]+?)\s*\}\}/gu;

export function getPromptVariables(template: string): string[] {
	return [...new Set(Array.from(template.matchAll(variablePattern), (match) => match[1].trim()).filter(Boolean))];
}

export function fillPromptTemplate(template: string, values: Map<string, string>): string {
	return template.replace(variablePattern, (token, key: string) => values.get(key.trim())?.trim() || token);
}

export interface PromptVariant {
	label: string;
	prompt: string;
}

export function buildPromptVariants(base: string, lines: string): PromptVariant[] {
	const prompt = base.trim();
	if (!prompt) return [];
	return lines
		.split('\n')
		.map((line) => line.trim())
		.filter(Boolean)
		.map((label) => ({ label, prompt: prompt + '\n' + label }));
}
