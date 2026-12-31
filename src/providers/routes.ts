import type { Service } from "../core/conversation";

export interface ConversationRoute {
  service: Service;
  source: string;
  id: string;
}

// 一覧・専用 AI は除外する。共有画面は ChatGPT の個別の共有 ID だけを許可する。
const routes: Record<string, [Service, RegExp]> = {
  "https://chatgpt.com": ["ChatGPT", /^\/(?:g\/g-p-[\w-]+\/)?c\/([\w-]+)\/?$/],
  "https://chat.openai.com": ["ChatGPT", /^\/(?:g\/g-p-[\w-]+\/)?c\/([\w-]+)\/?$/],
  "https://gemini.google.com": ["Gemini", /^\/(?:u\/\d+\/)?app\/([a-f\d]{16})\/?$/i],
  "https://claude.ai": ["Claude", /^\/chat\/([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})\/?$/i]
};

export function conversationRoute(raw?: string): ConversationRoute | null {
  const url = raw && URL.parse(raw);
  if (!url || url.protocol !== "https:" || url.username || url.password) return null;
  const route = routes[url.origin];
  if (!route) return null;
  const [service, path] = route;
  const share = url.origin === "https://chatgpt.com" &&
    /^\/share\/([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})\/?$/i.exec(url.pathname);
  const id = (share || path.exec(url.pathname))?.[1];
  return id ? { service, source: url.origin + url.pathname, id } : null;
}
