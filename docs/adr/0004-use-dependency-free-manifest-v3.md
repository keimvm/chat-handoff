# Use dependency-free Manifest V3

The initial extension should use plain Manifest V3 without a bundler, TypeScript, React, or external npm dependencies. The main risks are ChatGPT DOM extraction, long Conversation Exports, permissions, and browser compatibility, so the first implementation should keep the build and runtime surface small until those risks are proven.
