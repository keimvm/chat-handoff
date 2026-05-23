# Use an offscreen clipboard fallback

Copying a Conversation Copy should first use the popup clipboard API, then fall back to a background-managed offscreen document when the browser blocks popup clipboard access. If both clipboard paths fail, the user can still download the Conversation Export as a `.md` file, so captured conversation content is not lost when copy permissions vary across supported Chromium browsers.
