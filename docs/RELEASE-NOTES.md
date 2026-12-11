# Release Notes

Use `MAJOR.MINOR.PATCH`: bump the first number for major releases, the second for new features and minor releases, and the third for bug fixes and small changes. Reset the numbers to the right of the one you bump. Keep the package version, lockfile, and README badge in sync; add an in-app What's New entry for releases worth announcing.

## 2.5.1 - 2026-12-11

- Public reader links display the project title and expose bookmark and follow controls directly. Follow state is restored from the account, and readers can unfollow without removing their bookmark.
- The Reading Shelf uses interior EPUB illustrations rather than repeating the declared cover inside the open book.
- No new database migration is required.

## 2.5.0 - 2026-12-11

- Expanded Team Workflow with multiple stage assignments, revision comparison, chapter handoffs, and Lead publication.
- Added the Reading bookshelf with EPUB covers, synced bookmarks and follows, and in-app notices for new translated chapters.
- Added a direct Follow novel button to signed-in public readers. The reader now starts at 20 px when no size has been saved and prefers translated headings over generated chapter labels.
- The bookshelf requires the `202612110001_reading_list.sql` migration before deployment.

## Bug fixes

- **BF-001:** Public reader links now show only the translated edition. If a translated export cannot be prepared, the reader reports the failure instead of silently showing the original book.

## 2.1.0 - 2026-11-02

### Fixes and maintenance

- Routed signed-in local-project comments to the correct account-scoped IndexedDB records. Guest notes remain separate; no comments are implicitly migrated or uploaded. Preserved viewer restrictions and discarded stale reads/write completions after account or project changes.
- Made reader render results explicit so failed access checks cannot be announced as ready. Preserved pre-render authorisation and prevented stale responses or EPUB preparation from changing a newer chapter or closed reader.
- Reused the authorised Feedback Hub preflight response instead of requesting the same ticket list twice. Empty results, permission errors, fresh reopen/filter reads and founder fallback behaviour remain supported.
- Guarded legacy founder-inbox reads, screenshot callbacks and deletion UI completions against sign-out, account changes, closed dialogs and superseding requests. Failed screenshot downloads remain retryable after report collapse; successful downloads clear the loading message while collapsed.
- Removed two unused private reader helpers, an unused editor lookup and an unassigned planet timer with no-op cleanup. Retained exported/tested interfaces and active compatibility paths.
- Updated current architecture, setup, stack and release guides; added mocked browser regressions for local comments, reader status and feedback lifecycle behaviour. Historical release records remain unchanged.

### Updates already live since v2.0.0

- Reflowed editor provider/tool controls, sized panes from available viewport height, and adapted library, hero, reader and dialog layouts for narrow, short and wide screens. Preserved the compact provider bar on wide desktops.
- Added the GitHub contribution/star/watch option inside Support, with an update about ongoing optimisation and code cleanup. Payment links remain unavailable.

No database migration, dependency upgrade, new language route or paid-access change is included. This release does not establish the cause of every historical lost-work report or guarantee recovery of previously unsaved work. Automated cloud-path verification uses mocks and local fixtures, not live Supabase acceptance.

## 2.0.0 - 2026-10-29

- Added Korean and Simplified Chinese as targets for Japanese/English and as sources for English, bringing the route count to 25. EPUB metadata preserves the Simplified Chinese script tag.
- Added a default translation-pair dropdown in Account preferences, saved to account metadata for signed-in users and browser storage for guests. New accounts are offered language setup on their first sign-in; existing projects retain their own pair.
- Rendered chapter progress explicitly in orange, without hover highlighting or click activation. Added community icon links to the hero, Libron for selected labels, and separate README/social artwork.
- Deferred desktop-app exploration without reserving v2 for it. Added creator review requirements for commit wording and new-version announcements.

- Project cards in grid and list views and the Continue bar now open the project when clicked, with keyboard access and a subtle hover enlargement.
- On touchscreens, double-tap a project surface to open it. A single tap on a gallery cover reveals its actions; explicit action buttons still work with one tap.
- Cover images now retain full opacity, with a separate acrylic overlay and slight backdrop blur tuned independently for light and dark themes.
- Fixed Continue-bar artwork bleeding into its border during hover scaling; enlarged the hero social-link buttons.
- Locked chapter navigation while a translation is running.
- No new database migration is required. This is a web release; desktop-app work remains deferred.

## 0.9.1 - 2026-10-26

- Added Vietnamese, Russian, German, Spanish, Italian, and Portuguese to English translation routes, bringing the supported production route count to 19.
- Generated the project source-language selector from the production route map and extended prompts, project persistence, backups, and English export metadata to the new routes.
- Added an accessible theme switch to the EPUB reader. It uses the existing site-wide preference and persists across reader, library, editor, public-reader, and reload transitions.
- No database migration is required.

## 0.9.0 - 2026-10-26

- Replaced the Account editable-project management button with browser-local editor preferences for spellcheck and optional device storage of API keys and URLs. Changes apply to the open editor and persist across project openings; editor controls update the same preferences.
- Simplified public reader previews to use just the book title, without a generic description.
- No database migration is required.

## 0.8.0 - 2026-10-26

- Public reader links now serve book-specific social preview metadata and the original EPUB cover, with text-only fallbacks for books without a supported cover.
- Cover requests revalidate the public link before serving an image, including cache hits. Revoked links no longer serve covers; previously cached copies on external services cannot be recalled.
- Added bounded server-side cover extraction and regression tests. No database migration is required. Self-hosted deployments must route `/reader` through the reader API and package the built `dist/index.html` with it.

## 0.7.0 - 2026-10-25

- Added a cover gallery alongside grid and list layouts, with a remembered layout preference, lazy EPUB cover loading, and title fallbacks.
- Replaced the chapter actions dialog with a cursor-positioned context menu, keyboard navigation, sidebar multi-selection, and retained destructive-action confirmation.
- Feedback contact links now use accessible Reddit and Discord icons.
- No new database migration is required for this release.

## 0.6.0 - 2026-10-24

- Added private feedback ticket conversations, founder-only status transitions, rejection reasons, and polled unread indicators. Added Reddit and Discord contact links.
- Added right-click sidebar chapter actions for bulk completion, unfinished status, and deletion with confirmation. Shift+F10 opens the same dialog; normal clicks still navigate. Completion requires translation text.
- Deleted EPUB sections are removed from translated export packages and navigation; optional image cleanup preserves covers and images referenced by retained content. Uploaded originals remain unchanged.
- Replaced community-mode billing cards with cloud project/storage usage.
- Fixed collaboration startup overwriting edits made during initialization, and separated local outbox persistence from network uploads.
- EPUB export now checkpoints locally without waiting for cloud uploads, prevents duplicate concurrent builds, and reports a bounded timeout. Download blob URLs remain valid longer for large files.
- Required migrations: `202610240001_feedback_tickets.sql`, `202610240002_reader_chapter_state.sql`, and `202610250001_feedback_status_message_length.sql`.
- The saving fixes address reproduced code defects. They do not establish the cause of every lost-work report or guarantee recovery of previously unsaved work.

## 0.5.0 - 2026-10-20

- Opened all current product features through community access while retaining project permissions and cloud capacity limits.
- Retained paid-plan testing in isolated environments and blocked production checkout.
- Added an optional ten-second home-screen donation notice and a placeholder support dialog.
- Added Japanese-to-Portuguese and English-to-Portuguese routes, prompt labels, and regression coverage.
- Updated the README and signed-in feature announcement.
- Refreshed novel-suite branding and root/home link preview imagery alongside this feature release.
- Deployment prerequisite: apply `202610200001_community_access.sql`. Existing subscriptions are not automatically canceled.

## 0.4.6 - 2026-10-18

- Added Japanese-to-Italian and English-to-Italian production translation routes.
- Added Italian prompt naming, editor language labels, EPUB language metadata, plan details, and route validation.
- Added a signed-in What's New announcement for Italian support.

## 0.4.3 - 2026-10-13

- Show What's New only to signed-in accounts; guests and the sign-in page never open the popup.
- Close release notes on account changes and discard checks started by a previous account.

## 0.4.2 - 2026-10-13

- Replaced the copper moon with a grey cratered lunar surface.
- Prevented text selection and image dragging during globe interaction.
- Made the hidden sequence require fifteen turns within fifteen seconds, resetting after a pause.
- Replaced the generated cutscene with the selected JoJo Land animation, loaded from YouTube only after unlocking, with attribution and a Close control.

## 0.4.1 - 2026-10-12

- Restored the smooth orange planet with moving directional lighting.
- Kept orbit halves and the moon aligned in one shared orbital plane.
- Made rotation follow dragging with momentum on release; clicking alone does not accelerate it.
- Cards now fade fully away during dragging without blur and return as momentum settles.

## 0.4.0 - 2026-10-12

- Updated plan details for supported providers, language routes, and the complete Teams review workflow.
- Added an ambient rotating landing-page planet, drifting orbits, and a revolving moon.
- Added pointer, touch, and keyboard planet spinning with velocity-based card fading and an original hidden time-acceleration sequence.
- Removed the ineffective translation-style selector and standardized translations on the natural/localized baseline plus editable Teams prompts.
- Made editor header notices dismiss automatically after ten seconds without repeated collaboration polls keeping them alive.
- Refreshed README screenshots in Eclipse mode and automated GitHub Releases for future package versions.

## 0.3.0 - 2026-10-12

- Added nine controlled production translation routes from Japanese or English.
- Added optional Teams chapter workflows with immutable review handoffs and per-chapter publication.
- Added shared and personal master prompt editing for Teams.
- Added account-synced What’s New notices and a permanent release history.
- Centered the provider model import dialog.
- Updated product documentation and canonical links for `dusktranslate.com`.
