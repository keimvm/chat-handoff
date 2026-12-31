import type { ConversationTurn, Reference, Service } from "./conversation";

function label(text: string) {
  return text.replace(/[\r\n]+/g, " ").trim();
}

export function imagePath(number: number) {
  return "images/" + String(number).padStart(3, "0") + ".png";
}

// ZIP と本文で同じ順に呼ぶ。元の拡張子を保ち、パスの持ち込みと展開時の上書きを防ぐ。
export function filePaths() {
  const used = new Set<string>();
  return (name: string) => {
    const leaf = name.split(/[\\/]/).at(-1)!.normalize("NFC")
      .replace(/[:*?"<>|\p{Cc}\p{Cf}]/gu, "_").replace(/^[. ]+|[. ]+$/g, "") || "file";
    const ext = leaf.match(/\.[\w-]{1,16}$/)?.[0] ?? "";
    let base = [...leaf.slice(0, leaf.length - ext.length)].slice(0, 50).join("").replace(/[. ]+$/, "");
    if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(base)) base = "_" + base;
    let candidate = base + ext;
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = base + "-" + n + ext;
    used.add(candidate.toLowerCase());
    return "files/" + candidate;
  };
}

export function conversationCopy(turns: readonly ConversationTurn[], saved?: ReadonlyMap<Reference, number>): string {
  const lines = ["## Conversation", ""];
  const filePath = filePaths();
  for (const { role, markdown, attachments } of turns) {
    lines.push(role === "user" ? "### User" : "### Assistant", "");
    if (markdown.trim()) lines.push(markdown.replace(/\r\n/g, "\n").trim(), "");
    if (!attachments?.length) continue;
    lines.push("Referenced Attachments:");
    for (const item of attachments) {
      const kind = { image: "Image", file: "File", artifact: "Artifact" }[item.kind];
      const number = saved?.get(item);
      let name = label(item.name);
      if (number && item.kind === "file") {
        const path = encodeURI(filePath(item.name)).replace(/[&#?()]/g, ch => "%" + ch.charCodeAt(0).toString(16));
        name = `[${name.replace(/[\\[\]]/g, "\\$&")}](${path})`;
      }
      lines.push(`- ${kind}: ${name}`);
      if (item.altText) lines.push("  - Alt text: " + label(item.altText));
      if (item.caption) lines.push("  - Caption: " + label(item.caption));
      if (number && item.kind === "image") lines.push(`  - ![Image ${number}](${imagePath(number)})`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

// 会話へのリンクかどうかはサービス側で判定済み。保存時だけ出典と日時を加える。
export function conversationExport(body: string, service: Service, sourceUrl: string, exportedAt: Date): string {
  const source = URL.parse(sourceUrl);
  if (source?.protocol !== "https:") throw new Error("invalid-source");
  return [
    `# ${service} Conversation Export`, "",
    `- Source: ${source.origin}${source.pathname}`,
    `- Exported at: ${exportedAt.toISOString()}`, "", body
  ].join("\n");
}
