# Transfer Conversation Exports in chunks

The popup should not receive a full Conversation Export as one large message. The content script creates the export, the popup reads it in chunks, and the export is cleared afterward, which keeps long conversations from depending on one oversized extension message or a long-lived popup response.
