# Transfer handoff Markdown in chunks

The popup should not receive a full Conversation Copy or Conversation Export as one large message. The content script creates the Markdown, the popup reads it in chunks, and the stored Markdown is cleared afterward, which keeps long conversations from depending on one oversized extension message or a long-lived popup response.
