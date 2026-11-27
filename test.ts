import assert from "node:assert/strict";
import { parse } from "./gemtext.ts";

const doc = [
	"# Title", "##Sub", "plain", "=> gemini://x.org/ Label here", "=>http://a", "* item", "> quoted",
	"```alt", "# not heading", "=> not link", "```", "after",
].join("\n");

const kinds = parse(doc).map((l) => l.kind);
assert.deepEqual(kinds, ["h1", "h2", "text", "link", "link", "list", "quote", "fence", "pre", "pre", "fence", "text"]);

const [, h2, , link, bare, list, quote, fence] = parse(doc);
assert.equal(h2.text, "Sub");
assert.deepEqual([link.url, link.text], ["gemini://x.org/", "Label here"]);
assert.deepEqual([bare.url, bare.text], ["http://a", ""]);
assert.equal(list.text, "item");
assert.equal(quote.text, "quoted");
assert.equal(fence.text, "alt");
console.log("ok");

import { resolve, hasScheme } from "./gemtext.ts";
assert.equal(resolve("a/b", "c.gmi"), "a/b/c.gmi");
assert.equal(resolve("a/b", "../c.gmi?x#y"), "a/c.gmi");
assert.equal(resolve("a/b", "/c.gmi"), "c.gmi");
assert.equal(resolve("a", "sub/"), "a/sub/index.gmi");
assert.equal(resolve("", "./c.gmi"), "c.gmi");
assert.equal(hasScheme("gemini://x"), true);
assert.equal(hasScheme("c:foo"), true);
assert.equal(hasScheme("./x"), false);
console.log("ok resolve");
