const assert = require("node:assert/strict");
const test = require("node:test");

const { extractVisibleConversation } = require("../src/visible-conversation-extractor.js");

function text(value) {
  return {
    nodeType: 3,
    textContent: value
  };
}

function element(tagName, attributes = {}, children = []) {
  const normalizedTagName = tagName.toUpperCase();
  const node = {
    nodeType: 1,
    tagName: normalizedTagName,
    children,
    childNodes: children,
    textContent: children.map((child) => child.textContent || "").join(""),
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(attributes, name) ? attributes[name] : null;
    },
    matches(selector) {
      if (selector === "button, svg, nav, form, input, textarea, select") {
        return ["BUTTON", "SVG", "NAV", "FORM", "INPUT", "TEXTAREA", "SELECT"].includes(normalizedTagName);
      }
      if (selector === "[aria-hidden='true']") {
        return attributes["aria-hidden"] === "true";
      }
      return false;
    },
    querySelector(selector) {
      return findFirst(node, selector);
    }
  };
  return node;
}

function findFirst(node, selector) {
  for (const child of node.children || []) {
    if (matchesSelector(child, selector)) {
      return child;
    }
    const nested = findFirst(child, selector);
    if (nested) {
      return nested;
    }
  }
  return null;
}

function matchesSelector(node, selector) {
  if (selector === "[data-message-author-role]") {
    return Boolean(node.getAttribute && node.getAttribute("data-message-author-role"));
  }
  return false;
}

test("extracts ordered visible User and Assistant turns with basic Content Structure", () => {
  const turns = [
    element("article", { "data-testid": "conversation-turn-1", "data-message-author-role": "user" }, [
      element("p", {}, [text("Please summarize this.")]),
      element("ul", {}, [
        element("li", {}, [text("Keep it short")]),
        element("li", {}, [text("Use Markdown")])
      ]),
      element("button", {}, [text("Copy")])
    ]),
    element("article", { "data-testid": "conversation-turn-2", "data-message-author-role": "assistant" }, [
      element("p", {}, [
        text("Read "),
        element("a", { href: "https://example.com" }, [text("the source")]),
        text(".")
      ]),
      element("pre", {}, [element("code", { class: "language-js" }, [text("console.log(\"ok\");")])])
    ])
  ];

  const doc = {
    querySelectorAll(selector) {
      assert.equal(selector, "main [data-testid^='conversation-turn-']");
      return turns;
    }
  };

  const conversation = extractVisibleConversation({
    document: doc,
    sourceUrl: "https://chatgpt.com/c/abc123",
    exportedAt: "2026-05-23T03:04:05.000Z"
  });

  assert.deepEqual(conversation, {
    sourceUrl: "https://chatgpt.com/c/abc123",
    exportedAt: "2026-05-23T03:04:05.000Z",
    completeness: {
      status: "current-dom",
      notice: "Only currently available conversation turns were captured."
    },
    turns: [
      {
        role: "user",
        markdown: "Please summarize this.\n\n- Keep it short\n- Use Markdown"
      },
      {
        role: "assistant",
        markdown: "Read [the source](https://example.com).\n\n```js\nconsole.log(\"ok\");\n```"
      }
    ]
  });
});
