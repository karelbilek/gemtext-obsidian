import { Plugin, TextFileView, Vault, WorkspaceLeaf } from "obsidian";
import { EditorState, Range } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, keymap } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { classify, hasScheme, parse, resolve } from "./gemtext.ts";

const VIEW_TYPE = "gemtext";

const LINE_CLASS: Record<string, string> = {
	h1: "HyperMD-header HyperMD-header-1", h2: "HyperMD-header HyperMD-header-2", h3: "HyperMD-header HyperMD-header-3",
	list: "HyperMD-list-line HyperMD-list-line-1", quote: "HyperMD-quote HyperMD-quote-1",
	pre: "HyperMD-codeblock HyperMD-codeblock-bg", fence: "HyperMD-codeblock HyperMD-codeblock-bg",
	link: "gmi-link", text: "",
};
const mark = (cls: string) => Decoration.mark({ class: cls });

// ponytail: rescans whole doc on every change; gemtext files are tiny. Use StreamLanguage if it ever lags.
function decorate(view: EditorView): DecorationSet {
	const out: Range<Decoration>[] = [];
	const doc = view.state.doc;
	let pre = false;
	for (let i = 1; i <= doc.lines; i++) {
		const line = doc.line(i);
		const { kind, text } = classify(line.text, pre);
		const f = line.from;
		let cls = LINE_CLASS[kind];
		if (kind === "fence") { cls += pre ? " HyperMD-codeblock-end HyperMD-codeblock-end-bg" : " HyperMD-codeblock-begin HyperMD-codeblock-begin-bg"; pre = !pre; }
		if (cls) out.push(Decoration.line({ class: cls }).range(f));
		const n = line.text.length - text.length; // prefix length (marker + whitespace)
		if (kind.startsWith("h") || kind === "fence") out.push(mark("cm-formatting cm-formatting-header").range(f, f + Math.min(n, 3)));
		else if (kind === "list") out.push(mark("cm-formatting cm-formatting-list cm-formatting-list-ul").range(f, f + 2));
		else if (kind === "quote") { out.push(mark("cm-formatting cm-formatting-quote").range(f, f + 1)); if (text) out.push(mark("cm-quote").range(f + n, line.to)); }
		else if (kind === "link") {
			const m = /^(=>\s*)(\S*)(\s*)/.exec(line.text)!;
			out.push(mark("cm-formatting cm-formatting-link").range(f, f + m[1].length));
			if (m[2]) out.push(mark("cm-url").range(f + m[1].length, f + m[1].length + m[2].length));
			if (text) out.push(mark("cm-link").range(f + m[0].length, line.to));
		}
	}
	return Decoration.set(out, true);
}

const gemtextHighlight = ViewPlugin.fromClass(
	class {
		decorations: DecorationSet;
		constructor(view: EditorView) { this.decorations = decorate(view); }
		update(u: ViewUpdate) { if (u.docChanged) this.decorations = decorate(u.view); }
	},
	{ decorations: (v) => v.decorations },
);

class GemtextView extends TextFileView {
	editor: EditorView;
	preview: HTMLElement;
	previewing = false;
	loading = false;

	constructor(leaf: WorkspaceLeaf) {
		super(leaf);
		this.contentEl.addClass("gmi-view");
		// getConfig is undocumented; reads the "Readable line length" setting.
		const vault = this.app.vault as Vault & { getConfig?: (key: string) => unknown };
		const readable = vault.getConfig?.("readableLineLength") !== false;
		const editorEl = this.contentEl.createDiv({ cls: "markdown-source-view cm-s-obsidian mod-cm6 gmi-editor" });
		editorEl.toggleClass("is-readable-line-width", readable);
		this.editor = new EditorView({
			parent: editorEl,
			state: EditorState.create({
				extensions: [
					history(),
					keymap.of([...defaultKeymap, ...historyKeymap]),
					EditorView.lineWrapping,
					EditorView.domEventHandlers({
						mousedown: (e, view) => {
							if (!(e.metaKey || e.ctrlKey)) return false;
							const pos = view.posAtCoords(e);
							return pos != null && this.followLinkAt(pos, true);
						},
					}),
					gemtextHighlight,
					EditorView.updateListener.of((u) => { if (u.docChanged && !this.loading) this.requestSave(); }),
				],
			}),
		});
		const previewEl = this.contentEl.createDiv({ cls: "markdown-preview-view markdown-rendered gmi-preview" });
		previewEl.toggleClass("is-readable-line-width", readable);
		this.preview = previewEl.createDiv({ cls: "markdown-preview-sizer markdown-preview-section" });
		this.registerDomEvent(previewEl, "click", (e) => {
			const a = (e.target as HTMLElement).closest("a");
			if (!a || hasScheme(a.getAttribute("href") ?? "")) return;
			e.preventDefault();
			void this.openLink(a.getAttribute("href") ?? "", e.metaKey || e.ctrlKey);
		});
	}

	async onOpen() {
		this.addAction("book-open", "Toggle preview", () => this.toggle());
	}

	getViewType() { return VIEW_TYPE; }
	getDisplayText() { return this.file?.basename ?? "Gemtext"; }
	getViewData() { return this.editor.state.doc.toString(); }

	setViewData(data: string) {
		this.loading = true;
		this.editor.dispatch({ changes: { from: 0, to: this.editor.state.doc.length, insert: data } });
		this.loading = false;
		if (this.previewing) this.render();
	}

	clear() { this.setViewData(""); }

	async onClose() { this.editor.destroy(); }

	// Returns true if line at pos was a link line.
	followLinkAt(pos: number, newLeaf = false): boolean {
		const doc = this.editor.state.doc;
		const n = doc.lineAt(pos).number;
		let pre = false;
		for (let i = 1; i < n; i++) if (doc.line(i).text.startsWith("```")) pre = !pre;
		const l = classify(doc.line(n).text, pre);
		if (l.kind !== "link" || !l.url) return false;
		void this.openLink(l.url, newLeaf);
		return true;
	}

	async openLink(url: string, newLeaf = false) {
		if (hasScheme(url)) { window.open(url); return; }
		let path = resolve(this.file?.parent?.path ?? "", url);
		let f = this.app.vault.getFileByPath(path) ?? this.app.vault.getFileByPath(path + ".gmi");
		if (!f) {
			if (!/\.[a-z0-9]+$/i.test(path)) path += ".gmi";
			const dir = path.slice(0, path.lastIndexOf("/"));
			if (dir && !this.app.vault.getFolderByPath(dir)) await this.app.vault.createFolder(dir);
			f = await this.app.vault.create(path, "");
		}
		await this.app.workspace.getLeaf(newLeaf).openFile(f);
	}

	toggle() {
		this.previewing = !this.previewing;
		this.contentEl.toggleClass("gmi-previewing", this.previewing);
		if (this.previewing) this.render(); else this.editor.focus();
	}

	render() {
		const root = this.preview;
		root.empty();
		let ul: HTMLElement | null = null;
		let pre: HTMLElement | null = null;
		for (const l of parse(this.getViewData())) {
			if (l.kind !== "list") ul = null;
			switch (l.kind) {
				case "fence":
					pre = pre ? null : root.createEl("pre", { attr: l.text ? { "aria-label": l.text } : {} });
					break;
				case "pre": pre!.appendText(l.text + "\n"); break;
				case "h1": case "h2": case "h3": root.createEl(l.kind, { text: l.text }); break;
				case "list": (ul ??= root.createEl("ul")).createEl("li", { text: l.text }); break;
				case "quote": root.createEl("blockquote", { text: l.text }); break;
				case "link":
					root.createEl("p").createEl("a", {
						text: l.text || l.url, href: l.url,
						cls: hasScheme(l.url ?? "") ? "external-link" : "internal-link", attr: { rel: "noopener" },
					});
					break;
				default: root.createEl("p", { text: l.text });
			}
		}
	}
}

export default class GemtextPlugin extends Plugin {
	onload() {
		this.registerView(VIEW_TYPE, (leaf) => new GemtextView(leaf));
		this.registerExtensions(["gmi", "gemini"], VIEW_TYPE);
		this.addCommand({
			id: "follow-link",
			name: "Follow link under cursor",
			checkCallback: (checking) => {
				const v = this.app.workspace.getActiveViewOfType(GemtextView);
				if (!v || v.previewing) return false;
				if (!checking) v.followLinkAt(v.editor.state.selection.main.head);
				return true;
			},
		});
	}
}
