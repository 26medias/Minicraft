import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const css = readFileSync('src/ui/ui.css', 'utf8');
const rule = (sel: string): string => new RegExp(`${sel.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';

describe('Craft layout rules (spec §4.2; Task 7 measures the real layout)', () => {
	it('the tab strip wraps', () => expect(rule('.craft-tabs')).toMatch(/flex-wrap:\s*wrap/));
	it('the card is as tall as the screen less a margin, and counts its padding', () => {
		expect(rule('.inventory-card')).toMatch(/max-height:\s*calc\(100vh - 24px\)/);
		expect(rule('.inventory-card')).toMatch(/box-sizing:\s*border-box/);
	});
	it('the panel can shrink and the grid scrolls', () => {
		expect(rule('.craft-panel')).toMatch(/min-height:\s*0/);
		expect(rule('.craft-grid')).toMatch(/overflow-y:\s*auto/);
		expect(rule('.craft-grid')).toMatch(/min-height:\s*0/);
	});
});
