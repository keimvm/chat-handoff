(function exposeVisibleConversationExtractor(root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.ChatGptHandoffVisibleConversationExtractor = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function factory() {
  const turnSelector = "main [data-testid^='conversation-turn-']";

  function extractVisibleConversation(input) {
    const documentRef = input.document;
    const turnElements = Array.from(documentRef.querySelectorAll(turnSelector));
    const turns = [];

    for (const turnElement of turnElements) {
      const role = getTurnRole(turnElement);
      if (!role) {
        continue;
      }

      const markdown = normalizeMarkdown(renderChildren(turnElement));
      if (!markdown) {
        continue;
      }

      turns.push({ role, markdown });
    }

    return {
      sourceUrl: String(input.sourceUrl || ""),
      exportedAt: String(input.exportedAt || new Date().toISOString()),
      completeness: {
        status: "current-dom",
        notice: "Only currently available conversation turns were captured."
      },
      turns
    };
  }

  function getTurnRole(turnElement) {
    const directRole = getAttribute(turnElement, "data-message-author-role");
    if (directRole === "user" || directRole === "assistant") {
      return directRole;
    }

    const roleElement =
      typeof turnElement.querySelector === "function" ? turnElement.querySelector("[data-message-author-role]") : null;
    const nestedRole = getAttribute(roleElement, "data-message-author-role");
    if (nestedRole === "user" || nestedRole === "assistant") {
      return nestedRole;
    }

    return null;
  }

  function renderNode(node) {
    if (!node) {
      return "";
    }

    if (node.nodeType === 3) {
      return collapseInlineWhitespace(node.textContent || "");
    }

    if (node.nodeType !== 1 || shouldSkipElement(node)) {
      return "";
    }

    const tagName = String(node.tagName || "").toLowerCase();

    if (tagName === "p") {
      return renderChildren(node).trim() + "\n\n";
    }

    if (tagName === "br") {
      return "\n";
    }

    if (tagName === "a") {
      const text = renderChildren(node).trim() || getAttribute(node, "href");
      const href = getAttribute(node, "href");
      return href ? "[" + text + "](" + href + ")" : text;
    }

    if (tagName === "pre") {
      return renderCodeBlock(node) + "\n\n";
    }

    if (tagName === "code" && parentTagName(node) !== "pre") {
      return "`" + String(node.textContent || "").trim() + "`";
    }

    if (tagName === "ul" || tagName === "ol") {
      return renderList(node, tagName === "ol") + "\n";
    }

    if (tagName === "li") {
      return renderChildren(node).trim();
    }

    if (tagName === "blockquote") {
      return renderChildren(node)
        .trim()
        .split("\n")
        .map((line) => "> " + line)
        .join("\n") + "\n\n";
    }

    return renderChildren(node);
  }

  function renderChildren(node) {
    return Array.from(node.childNodes || node.children || []).map(renderNode).join("");
  }

  function renderCodeBlock(node) {
    const codeElement = firstChildByTagName(node, "code");
    const codeText = String((codeElement || node).textContent || "").replace(/\n+$/g, "");
    const language = getCodeLanguage(codeElement);
    return "```" + language + "\n" + codeText + "\n```";
  }

  function renderList(node, ordered) {
    const items = Array.from(node.children || []).filter((child) => String(child.tagName || "").toLowerCase() === "li");
    return items
      .map((item, index) => {
        const marker = ordered ? index + 1 + ". " : "- ";
        return marker + renderChildren(item).trim();
      })
      .join("\n");
  }

  function shouldSkipElement(node) {
    if (typeof node.matches === "function") {
      if (node.matches("button, svg, nav, form, input, textarea, select") || node.matches("[aria-hidden='true']")) {
        return true;
      }
    }

    const testId = getAttribute(node, "data-testid");
    return /copy|feedback|share|model|toolbar|composer/i.test(testId);
  }

  function firstChildByTagName(node, tagName) {
    const target = tagName.toLowerCase();
    return Array.from(node.children || []).find((child) => String(child.tagName || "").toLowerCase() === target) || null;
  }

  function getCodeLanguage(node) {
    const className = getAttribute(node, "class");
    const match = className.match(/(?:^|\s)language-([a-z0-9_-]+)/i);
    return match ? match[1] : "";
  }

  function parentTagName(_node) {
    return "";
  }

  function getAttribute(node, name) {
    return node && typeof node.getAttribute === "function" ? String(node.getAttribute(name) || "") : "";
  }

  function collapseInlineWhitespace(value) {
    return String(value).replace(/\s+/g, " ");
  }

  function normalizeMarkdown(value) {
    return String(value)
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  return {
    extractVisibleConversation
  };
});
