// Gemtext line classifier. Spec: https://geminiprotocol.net/docs/gemtext-specification.gmi
export type Kind = "text" | "link" | "h1" | "h2" | "h3" | "list" | "quote" | "pre" | "fence";
export interface Line { kind: Kind; text: string; url?: string }

export function classify(line: string, inPre: boolean): Line {
	if (line.startsWith("```")) return { kind: "fence", text: line.slice(3) };
	if (inPre) return { kind: "pre", text: line };
	if (line.startsWith("=>")) {
		const m = /^=>\s*(\S+)\s*(.*)$/.exec(line);
		return { kind: "link", url: m?.[1] ?? "", text: m?.[2] ?? "" };
	}
	if (line.startsWith("###")) return { kind: "h3", text: line.slice(3).trim() };
	if (line.startsWith("##")) return { kind: "h2", text: line.slice(2).trim() };
	if (line.startsWith("#")) return { kind: "h1", text: line.slice(1).trim() };
	if (line.startsWith("* ")) return { kind: "list", text: line.slice(2) };
	if (line.startsWith(">")) return { kind: "quote", text: line.slice(1).trimStart() };
	return { kind: "text", text: line };
}

export function parse(src: string): Line[] {
	let pre = false;
	return src.split("\n").map((l) => {
		const r = classify(l, pre);
		if (r.kind === "fence") pre = !pre;
		return r;
	});
}

export const hasScheme = (url: string) => /^[a-z][a-z0-9+.-]*:/i.test(url);

// Resolve gemtext href against directory of current file ("" = vault root). Vault root = capsule root.
export function resolve(dir: string, href: string): string {
	let path = href.replace(/[?#].*$/, "");
	if (path === "" || path.endsWith("/")) path += "index.gmi";
	const parts = path.startsWith("/") ? [] : dir.split("/").filter(Boolean);
	for (const p of path.split("/")) {
		if (p === "..") parts.pop();
		else if (p && p !== ".") parts.push(p);
	}
	return parts.join("/");
}
