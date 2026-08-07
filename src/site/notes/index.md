---
title: Welcome to Vault Garden
dg-publish: true
permalink: /
---

# Welcome to Vault Garden

This is a public, authenticated Digital Garden template for Obsidian notes.

## Features

- **Per-Project Authentication**: Lock specific folders or note subtrees behind password protection with JWT session cookies.
- **Dataview & DQL Support**: Pre-compiles Dataview queries into static HTML during build.
- **TaskNotes Integration**: Renders task lists and progress indicators natively.
- **AnuPpuccin / Obsidian Styling**: Full support for callout blocks, multi-column layouts, and dark/light mode themes.
- **Interactive Graph**: Client-side graph visualization that respects locked node boundaries.

---

## Quick Setup

1. Connect your Obsidian vault using the [Digital Garden Plugin](https://github.com/oleeskild/obsidian-digital-garden).
2. Configure private folders in `auth/projects.js`.
3. Set your `AUTH_SECRET` and project passwords in `.env.local` or your Vercel deployment settings.
