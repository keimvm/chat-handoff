(function exposeVisibleConversationExtractor(root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./target-conversation.js"));
  } else {
    root.ChatGptHandoffVisibleConversationExtractor = factory(root.ChatGptHandoffTargetConversation);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function factory(targetConversation) {
  const conversationTurnSelector = targetConversation.conversationTurnSelector;

  function extractVisibleConversation(input) {
    const documentRef = input.document;
    const turns = selectConversationTurns(documentRef);

    return {
      sourceUrl: String(input.sourceUrl || ""),
      exportedAt: String(input.exportedAt || new Date().toISOString()),
      completeness: input.completeness || {
        status: "current-dom",
        notice: "Only currently available conversation turns were captured."
      },
      turns
    };
  }

  function selectConversationTurns(documentRef) {
    return Array.from(documentRef.querySelectorAll(conversationTurnSelector))
      .filter(isVisibleElement)
      .map(createConversationTurn)
      .filter(Boolean);
  }

  function createConversationTurn(turnElement) {
    const role = getTurnRole(turnElement);
    if (!role) {
      return null;
    }

    const attachments = collectReferencedAttachments(turnElement);
    const markdown = renderContentStructure(turnElement);
    if (!hasConversationTurnContent(markdown, attachments)) {
      return null;
    }

    const turn = { role, markdown };
    if (attachments.length > 0) {
      turn.attachments = attachments;
    }
    return turn;
  }

  function hasConversationTurnContent(markdown, attachments) {
    return Boolean(markdown || attachments.length > 0);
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

  function renderContentStructure(turnElement) {
    return normalizeMarkdown(renderChildren(turnElement));
  }

  function renderNode(node) {
    if (!node) {
      return "";
    }

    if (node.nodeType === 3) {
      return collapseInlineWhitespace(node.textContent || "");
    }

    if (node.nodeType !== 1 || shouldSkipContentStructureElement(node)) {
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
      return renderList(node, tagName === "ol") + "\n\n";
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

    if (tagName === "table") {
      return renderTable(node) + "\n\n";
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

  function renderTable(node) {
    const rows = collectTableRows(node)
      .map((row) => Array.from(row.children || []).filter(isTableCell).map(renderTableCell))
      .filter((cells) => cells.length > 0);
    if (rows.length === 0) {
      return "";
    }

    const header = rows[0];
    const separator = header.map(() => "---");
    const body = rows.slice(1);
    return [header, separator, ...body].map(renderMarkdownTableRow).join("\n");
  }

  function collectTableRows(node) {
    const rows = [];
    collectDescendantsByTagName(node, "tr", rows);
    return rows;
  }

  function collectDescendantsByTagName(node, tagName, results) {
    for (const child of Array.from(node.children || [])) {
      if (String(child.tagName || "").toLowerCase() === tagName) {
        results.push(child);
      }
      collectDescendantsByTagName(child, tagName, results);
    }
  }

  function isTableCell(node) {
    const tagName = String(node.tagName || "").toLowerCase();
    return tagName === "th" || tagName === "td";
  }

  function renderTableCell(node) {
    return renderChildren(node)
      .trim()
      .replace(/\s*\n+\s*/g, " ")
      .replace(/\|/g, "\\|");
  }

  function renderMarkdownTableRow(cells) {
    return "| " + cells.join(" | ") + " |";
  }

  function shouldSkipContentStructureElement(node) {
    if (isHiddenElement(node)) {
      return true;
    }

    if (isReferencedAttachmentElement(node)) {
      return true;
    }

    return isInterfaceChromeElement(node);
  }

  function isInterfaceChromeElement(node) {
    if (typeof node.matches === "function") {
      if (node.matches("button, svg, nav, form, input, textarea, select") || node.matches("[aria-hidden='true']")) {
        return true;
      }
    }

    const testId = getAttribute(node, "data-testid");
    return (
      /copy|feedback|share|model|toolbar|composer|prompt-textarea/i.test(testId) ||
      getAttribute(node, "contenteditable") === "true" ||
      getAttribute(node, "role") === "textbox"
    );
  }

  function collectReferencedAttachments(node) {
    const attachments = [];
    visitElementDescendants(node, (element) => {
      const attachment = createReferencedAttachment(element);
      if (attachment) {
        attachments.push(attachment);
      }
    });
    return attachments;
  }

  function visitElementDescendants(node, callback) {
    for (const child of Array.from(node.children || [])) {
      if (child && child.nodeType === 1) {
        if (isHiddenElement(child) || isInterfaceChromeElement(child)) {
          continue;
        }
        callback(child);
        visitElementDescendants(child, callback);
      }
    }
  }

  function createReferencedAttachment(node) {
    const tagName = String(node.tagName || "").toLowerCase();
    if (tagName === "img") {
      const url = safeReferenceUrl(getAttribute(node, "src"));
      const name = basenameFromUrl(url) || visibleAttachmentLabel(node) || "image";
      const attachment = {
        kind: "image",
        name
      };
      const altText = getAttribute(node, "alt").trim();
      if (altText) {
        attachment.altText = altText;
      }
      if (url) {
        attachment.url = url;
      }
      return attachment;
    }

    if (tagName === "a" && isDownloadLink(node)) {
      const url = safeReferenceUrl(getAttribute(node, "href"));
      const name = getAttribute(node, "download").trim() || visibleAttachmentLabel(node) || basenameFromUrl(url) || "file";
      const attachment = {
        kind: "file",
        name
      };
      if (url) {
        attachment.url = url;
      }
      return attachment;
    }

    return null;
  }

  function isReferencedAttachmentElement(node) {
    const tagName = String(node.tagName || "").toLowerCase();
    return tagName === "img" || (tagName === "a" && isDownloadLink(node));
  }

  function isDownloadLink(node) {
    if (node && typeof node.hasAttribute === "function") {
      return node.hasAttribute("download");
    }
    return Boolean(getAttribute(node, "download"));
  }

  function visibleAttachmentLabel(node) {
    return (
      getAttribute(node, "aria-label").trim() ||
      getAttribute(node, "title").trim() ||
      String(node.textContent || "").trim()
    );
  }

  function safeReferenceUrl(value) {
    const url = String(value || "").trim();
    if (!url || /^(?:data|blob):/i.test(url)) {
      return "";
    }
    return url;
  }

  function basenameFromUrl(value) {
    const url = String(value || "").trim();
    if (!url) {
      return "";
    }

    const withoutQuery = url.split(/[?#]/)[0];
    const match = withoutQuery.match(/\/([^/]+)$/);
    return match ? decodeURIComponent(match[1]) : "";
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

  function isHiddenElement(node) {
    return getAttribute(node, "aria-hidden") === "true" || hasAttribute(node, "hidden") || isHiddenByStyle(node);
  }

  function isVisibleElement(node) {
    return !isHiddenElement(node);
  }

  function isHiddenByStyle(node) {
    const style = getAttribute(node, "style").toLowerCase();
    return /(?:^|;)\s*display\s*:\s*none\s*(?:;|$)/.test(style) || /(?:^|;)\s*visibility\s*:\s*hidden\s*(?:;|$)/.test(style);
  }

  function getAttribute(node, name) {
    return node && typeof node.getAttribute === "function" ? String(node.getAttribute(name) || "") : "";
  }

  function hasAttribute(node, name) {
    return node && typeof node.hasAttribute === "function" ? node.hasAttribute(name) : getAttribute(node, name) !== "";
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
