# Avoid persistent storage and external transfer

The extension should not send Conversation Exports to external servers, persist conversation content inside the extension, or write conversation text into diagnostic logs. Conversation content leaves the page only through explicit user actions: copying to the clipboard or downloading a `.md` file. This reduces privacy risk because Target Conversations may contain sensitive personal or business information.
