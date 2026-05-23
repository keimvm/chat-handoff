# ChatGPT Handoff

This context defines the language for exporting the content of one ChatGPT conversation for reuse outside ChatGPT.

## Language

**Target Conversation**:
The one ChatGPT conversation page currently selected by the user. A Target Conversation has many Conversation Turns and may include Referenced Attachments; shared-link views, project management screens, search results, and browser side panels are outside the term. A Project Conversation can be a Target Conversation when the selected page is one visible chat rather than the project workspace itself.
_Avoid_: all chats, chat history, account export

**Project Conversation**:
One visible ChatGPT chat that belongs to a ChatGPT Project. A Project Conversation is a conversation inside a project workspace, not the project workspace, project files, project instructions, member list, sharing settings, or every chat in the project.
_Avoid_: project export, project workspace, project folder dump

**Conversation Turn**:
One visible exchange item in a Target Conversation, authored either by the User or the Assistant. Conversation Turns are ordered as they appear in the conversation; unsent draft text, in-progress Assistant responses, and hidden regenerated alternatives are outside the term.
_Avoid_: message blob, transcript row

**User**:
The human participant who wrote prompts in the Target Conversation.
_Avoid_: customer, operator

**Assistant**:
The AI participant that produced responses in the Target Conversation.
_Avoid_: bot, model

**Referenced Attachment**:
A file or image that is part of a visible Conversation Turn and should be represented in the exported conversation. A Referenced Attachment is described by visible metadata, not by embedding or saving the underlying binary file.
_Avoid_: asset, upload artifact

**Conversation Export**:
A Markdown file representation of one Target Conversation, including source metadata, ordered Conversation Turns, and any Referenced Attachments. A Conversation Export is downloaded as a `.md` file; it does not intentionally include account names, email addresses, workspace names, internal IDs, cookies, or credentials.
_Avoid_: dump, scrape result, raw transcript, clipboard copy

**Conversation Copy**:
A clipboard-ready Markdown representation of the Conversation Turns and Referenced Attachments from one Target Conversation. A Conversation Copy excludes source metadata and other file-oriented context so it can be pasted directly into another tool.
_Avoid_: export file, download, metadata copy

**Content Structure**:
The readable structure of Conversation Turn text, such as paragraphs, lists, code blocks, links, quotes, and tables. Content Structure excludes ChatGPT controls, reaction buttons, model badges, and other interface chrome.
_Avoid_: styling, UI decoration

**Trace Context**:
The non-content diagnostic identifiers shown when export fails, including a Trace ID and Stage. Trace Context helps locate a failure without exposing Conversation Turn text or Referenced Attachment content.
_Avoid_: debug dump, transcript log

**Supported Browser**:
A Chromium extension environment where the user can run the extension against ChatGPT. Chrome and Edge are supported directly; ChatGPT Atlas is supported only when it can run the same Chromium extension workflow.
_Avoid_: every browser, guaranteed Atlas support

## Example Dialogue

Dev: When you say export a chat, do you mean every chat in the account?

Domain expert: No. Export only the Target Conversation the user has open.

Dev: Should attachments be ignored?

Domain expert: No. Referenced Attachments that appear in Conversation Turns are part of the Target Conversation.

Dev: What format should the handoff use?

Domain expert: Use Conversation Copy when pasting into another tool, and Conversation Export when saving a `.md` file.

Dev: Should the copied text include source URL and exported time?

Domain expert: No. Source metadata belongs to Conversation Export, not Conversation Copy.

Dev: Does Atlas support mean a separate Atlas product?

Domain expert: No. Treat Atlas as a Supported Browser only when it can run the same extension workflow as Chrome and Edge.
