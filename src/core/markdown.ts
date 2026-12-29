import type { ConversationTurn, Reference, Service } from "./conversation";

function label(text: string) {
  return text.replace(/[\r\n]+/g, " ").trim();
}

export function imagePath(number: number) {
  return "images/" + String(number).padStart(3, "0") + ".png";
}

export function conversationCopy(turns: readonly ConversationTurn[], images?: ReadonlyMap<Reference, number>): string {
  const lines = ["## Conversation", ""];
  for (const { role, markdown, attachments } of turns) {
    lines.push(role === "user" ? "### User" : "### Assistant", "");
    if (markdown.trim()) lines.push(markdown.replace(/\r\n/g, "\n").trim(), "");
    if (!attachments?.length) continue;
    lines.push("Referenced Attachments:");
    for (const item of attachments) {
      const kind = { image: "Image", file: "File", artifact: "Artifact" }[item.kind];
      lines.push(`- ${kind}: ${label(item.name)}`);
      if (item.altText) lines.push("  - Alt text: " + label(item.altText));
      if (item.caption) lines.push("  - Caption: " + label(item.caption));
      const number = images?.get(item);
      if (number) lines.push(`  - ![Image ${number}](${imagePath(number)})`);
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
