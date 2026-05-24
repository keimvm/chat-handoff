const assert = require("node:assert/strict");
const test = require("node:test");

const extractorPath = require.resolve("../src/visible-conversation-extractor.js");
const targetConversation = require("../src/target-conversation.js");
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
    hasAttribute(name) {
      return Object.prototype.hasOwnProperty.call(attributes, name);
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

function loadExtractorWithConversationTurnSelector(selector) {
  const originalSelector = targetConversation.conversationTurnSelector;
  delete require.cache[extractorPath];
  targetConversation.conversationTurnSelector = selector;
  const freshExtractor = require("../src/visible-conversation-extractor.js");
  targetConversation.conversationTurnSelector = originalSelector;
  delete require.cache[extractorPath];
  require("../src/visible-conversation-extractor.js");
  return freshExtractor;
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
      assert.equal(selector, targetConversation.conversationTurnSelector);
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

test("extracts Conversation Turns through the Target Conversation selector vocabulary", () => {
  const { extractVisibleConversation: extractWithTargetSelector } = loadExtractorWithConversationTurnSelector(
    "main article[data-chatgpt-handoff-turn]"
  );
  const turns = [
    element("article", { "data-chatgpt-handoff-turn": "1", "data-message-author-role": "user" }, [
      element("p", {}, [text("Selector vocabulary")])
    ])
  ];

  const conversation = extractWithTargetSelector({
    document: {
      querySelectorAll(selector) {
        return selector === "main article[data-chatgpt-handoff-turn]" ? turns : [];
      }
    },
    sourceUrl: "https://chatgpt.com/c/abc123",
    exportedAt: "2026-05-23T03:04:05.000Z"
  });

  assert.deepEqual(conversation.turns, [
    {
      role: "user",
      markdown: "Selector vocabulary"
    }
  ]);
});

test("extracts numbered lists, quotes, and tables as Markdown Content Structure", () => {
  const turns = [
    element("article", { "data-testid": "conversation-turn-1", "data-message-author-role": "assistant" }, [
      element("p", {}, [text("Checklist:")]),
      element("ol", {}, [
        element("li", {}, [text("First")]),
        element("li", {}, [text("Second")])
      ]),
      element("blockquote", {}, [element("p", {}, [text("quoted line")])]),
      element("table", {}, [
        element("thead", {}, [
          element("tr", {}, [
            element("th", {}, [text("Name")]),
            element("th", {}, [text("Status")])
          ])
        ]),
        element("tbody", {}, [
          element("tr", {}, [
            element("td", {}, [text("alpha")]),
            element("td", {}, [text("ready")])
          ])
        ])
      ])
    ])
  ];

  const conversation = extractVisibleConversation({
    document: {
      querySelectorAll() {
        return turns;
      }
    },
    sourceUrl: "https://chatgpt.com/c/abc123",
    exportedAt: "2026-05-23T03:04:05.000Z"
  });

  assert.equal(
    conversation.turns[0].markdown,
    [
      "Checklist:",
      "",
      "1. First",
      "2. Second",
      "",
      "> quoted line",
      "",
      "| Name | Status |",
      "| --- | --- |",
      "| alpha | ready |"
    ].join("\n")
  );
});

test("extracts visible Referenced Attachment metadata without embedded binary content", () => {
  const turns = [
    element("article", { "data-testid": "conversation-turn-1", "data-message-author-role": "user" }, [
      element("p", {}, [text("Please use these references.")]),
      element("img", {
        alt: "Quarterly chart",
        src: "https://example.com/chart.png"
      }),
      element("a", {
        href: "data:application/pdf;base64,JVBERi0x",
        download: "",
        "aria-label": "private-report.pdf"
      }, [text("private-report.pdf")])
    ])
  ];

  const conversation = extractVisibleConversation({
    document: {
      querySelectorAll() {
        return turns;
      }
    },
    sourceUrl: "https://chatgpt.com/c/abc123",
    exportedAt: "2026-05-23T03:04:05.000Z"
  });

  assert.deepEqual(conversation.turns[0], {
    role: "user",
    markdown: "Please use these references.",
    attachments: [
      {
        kind: "image",
        name: "chart.png",
        altText: "Quarterly chart",
        url: "https://example.com/chart.png"
      },
      {
        kind: "file",
        name: "private-report.pdf"
      }
    ]
  });
});

test("excludes Referenced Attachment candidates inside interface chrome", () => {
  const turns = [
    element("article", { "data-testid": "conversation-turn-1", "data-message-author-role": "assistant" }, [
      element("p", {}, [text("Use the visible chart.")]),
      element("img", {
        alt: "Visible chart",
        src: "https://example.com/visible-chart.png"
      }),
      element("div", { "data-testid": "message-toolbar" }, [
        element("img", {
          alt: "Copy icon",
          src: "https://example.com/copy-icon.png"
        }),
        element("a", {
          href: "https://example.com/toolbar-export.pdf",
          download: "",
          "aria-label": "Toolbar export"
        }, [text("Toolbar export")])
      ])
    ])
  ];

  const conversation = extractVisibleConversation({
    document: {
      querySelectorAll() {
        return turns;
      }
    },
    sourceUrl: "https://chatgpt.com/c/abc123",
    exportedAt: "2026-05-23T03:04:05.000Z"
  });

  assert.deepEqual(conversation.turns[0], {
    role: "assistant",
    markdown: "Use the visible chart.",
    attachments: [
      {
        kind: "image",
        name: "visible-chart.png",
        altText: "Visible chart",
        url: "https://example.com/visible-chart.png"
      }
    ]
  });
});

test("excludes hidden regenerated Assistant alternatives from Conversation Turns", () => {
  const turns = [
    element("article", { "data-testid": "conversation-turn-1", "data-message-author-role": "user" }, [
      element("p", {}, [text("Try again.")])
    ]),
    element("article", { "data-testid": "conversation-turn-2", "data-message-author-role": "assistant", hidden: "" }, [
      element("p", {}, [text("Hidden earlier alternative")])
    ]),
    element("article", { "data-testid": "conversation-turn-2", "data-message-author-role": "assistant" }, [
      element("p", {}, [text("Visible active alternative")])
    ])
  ];

  const conversation = extractVisibleConversation({
    document: {
      querySelectorAll() {
        return turns;
      }
    },
    sourceUrl: "https://chatgpt.com/c/abc123",
    exportedAt: "2026-05-23T03:04:05.000Z"
  });

  assert.deepEqual(conversation.turns, [
    {
      role: "user",
      markdown: "Try again."
    },
    {
      role: "assistant",
      markdown: "Visible active alternative"
    }
  ]);
});

test("excludes unsent compose-box draft text from Conversation Turns", () => {
  const turns = [
    element("article", { "data-testid": "conversation-turn-1", "data-message-author-role": "assistant" }, [
      element("p", {}, [text("Completed answer")]),
      element("div", { "data-testid": "prompt-textarea", contenteditable: "true", role: "textbox" }, [
        text("Unsent draft prompt")
      ])
    ])
  ];

  const conversation = extractVisibleConversation({
    document: {
      querySelectorAll() {
        return turns;
      }
    },
    sourceUrl: "https://chatgpt.com/c/abc123",
    exportedAt: "2026-05-23T03:04:05.000Z"
  });

  assert.deepEqual(conversation.turns, [
    {
      role: "assistant",
      markdown: "Completed answer"
    }
  ]);
});
