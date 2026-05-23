# Extract visible ChatGPT conversation content from the DOM

The extension exports the Target Conversation by reading the visible ChatGPT page DOM, not by calling ChatGPT internal APIs or inspecting network traffic. This keeps the product aligned with user-visible Conversation Turns, reduces permission and policy risk, and accepts that a Conversation Export may need a Completeness Notice when the page cannot prove every turn was captured.

The extractor may temporarily scroll the Target Conversation to load older Conversation Turns, but it should restore the user's starting position and stop after bounded effort. If bounded scrolling cannot confirm the full conversation, the Conversation Export records that through its Completeness Notice.
