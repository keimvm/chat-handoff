# Use an offscreen clipboard fallback

Copying a Conversation Export should first use the popup clipboard API, then fall back to a background-managed offscreen document when the browser blocks popup clipboard access. If both clipboard paths fail, the user can still download the `.md` file, so export content is not lost when copy permissions vary across supported Chromium browsers.
