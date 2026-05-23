# Extract visible ChatGPT conversation content from the DOM

The extension exports the Target Conversation by reading the visible ChatGPT page DOM, not by calling ChatGPT internal APIs or inspecting network traffic. This keeps the product aligned with user-visible Conversation Turns and reduces permission and policy risk, while accepting that the extension only represents Conversation Turns it can load from the user-visible page.

The extractor may temporarily scroll the Target Conversation to load older Conversation Turns, but it should restore the user's starting position and stop after bounded effort. Conversation Copy and Conversation Export should not include a Completeness Notice; they should contain the captured Conversation Turns and any Referenced Attachments.
