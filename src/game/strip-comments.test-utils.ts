// Test helper (not shipped; only *.test.ts import it). A source scan that reads main.ts as text can be fooled by a comment:
// `// player.stats = extras.stats;` still matches the pattern, so the scan stays green when the real line is gone.
// This blanks every comment (line, block, JSDoc) with spaces and keeps every newline, so offsets and line numbers do not move.
// It uses the TypeScript parser, so a `//` inside a string, a template or a regex literal is NOT taken for a comment.
import ts from 'typescript';

export function stripComments(source: string): string {
	const file = ts.createSourceFile('scan.ts', source, ts.ScriptTarget.Latest, true);
	const spans = new Map<number, number>();
	const add = (ranges: ts.CommentRange[] | undefined): void => { for (const r of ranges ?? []) spans.set(r.pos, r.end); };
	const walk = (node: ts.Node): void => {
		add(ts.getLeadingCommentRanges(source, node.getFullStart()));
		add(ts.getTrailingCommentRanges(source, node.getEnd()));
		for (const child of node.getChildren(file)) if (!ts.isJSDoc(child)) walk(child);
	};
	walk(file);
	let out = '';
	let at = 0;
	for (const [pos, end] of [...spans].sort((a, b) => a[0] - b[0])) {
		if (pos < at) continue;
		out += source.slice(at, pos) + source.slice(pos, end).replace(/[^\n]/g, ' ');
		at = end;
	}
	return out + source.slice(at);
}
